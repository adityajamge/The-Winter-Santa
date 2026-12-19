import { randomUUID } from 'node:crypto';
import { CognitoIdentityProviderClient, ListUsersCommand } from '@aws-sdk/client-cognito-identity-provider';
import type { Participant, ParticipantRoster } from './exchanges-contract.ts';
import { drawRevisionCondition, eventKey, getAccessibleExchange, getExchangeRecord, getMembership, maxTransactionAttempts, memberEventId, membershipCondition, membershipState, membershipVersion, readAssignmentVersion, readEventMemberships, readMembership, tableName, writeTransaction, type MembershipRecord, type Transaction } from './exchanges.ts';
import { readWishlistReadiness } from './wishlists.ts';
import { championshipDeparture, notifyChampionshipMembership } from './championship-store.ts';

const cognito = new CognitoIdentityProviderClient({});
type Failure = { status: 403 | 404 | 409; message: string };
const eventMissing: Failure = { status: 404, message: 'Event not found.' };
const membershipMissing: Failure = { status: 404, message: 'Participant not found.' };
const eventClosed: Failure = { status: 409, message: 'Membership changes are unavailable after the draw or when an event is cancelled.' };
const membershipChanged: Failure = { status: 409, message: 'This membership changed. Refresh the roster and try again.' };

export async function participantName(id: string, role: Participant['role']): Promise<string> {
  const pool = process.env.USER_POOL_ID;
  if (pool) {
    const { Users } = await cognito.send(new ListUsersCommand({ UserPoolId: pool, Filter: `sub = ${JSON.stringify(id)}`, Limit: 1 }));
    const attributes = Users?.[0]?.Attributes;
    const attribute = (key: string) => attributes?.find(({ Name }) => Name === key)?.Value?.trim();
    const fullName = [attribute('given_name'), attribute('family_name')].filter(Boolean).join(' ');
    const displayName = fullName || attribute('name');
    if (displayName) return displayName;
  }
  return role === 'organizer' ? 'Organizer' : 'Participant';
}

export async function listParticipants(userId: string, eventId: string): Promise<ParticipantRoster | Failure> {
  const access = await getAccessibleExchange(userId, eventId);
  if (!access) return eventMissing;
  const { record, membership } = access;
  const isOrganizer = record.eventOwnerId === userId;
  const canManageMembership = record.exchange.status === 'scheduled';
  const assignmentVersion = record.exchange.status === 'active' || record.exchange.status === 'completed' ? await readAssignmentVersion(record) : undefined;
  const memberships = new Map((await readEventMemberships(record)).map((member) => [member.id, member]));
  if (membership) {
    const current = await readMembership(membership.id);
    if (!current || membershipState(current) !== 'joined') return eventMissing;
    memberships.set(current.id, current);
  }

  const [ownerName, ownerReady] = await Promise.all([
    participantName(record.eventOwnerId, 'organizer'), readWishlistReadiness(record, record.eventOwnerId),
  ]);
  const owner: Participant = {
    id: record.eventOwnerId, name: ownerName, role: 'organizer', isYou: isOrganizer, joinedAt: record.createdAt, ready: ownerReady,
  };
  const participants = [owner];
  const removed: Participant[] = [];
  const visible = [...memberships.values()].filter((member) => (
    membershipState(member) === 'joined' || (isOrganizer && canManageMembership && membershipState(member) === 'removed')
  ));
  visible.sort((first, second) => first.createdAt.localeCompare(second.createdAt));
  const batchSize = 5;
  for (let offset = 0; offset < visible.length; offset += batchSize) {
    const entries = await Promise.all(visible.slice(offset, offset + batchSize).map(async (member) => {
      const id = member.id.split('#')[1];
      const isYou = userId === id;
      const isRemoved = membershipState(member) === 'removed';
      const [name, ready] = await Promise.all([participantName(id, 'participant'), !isRemoved && readWishlistReadiness(record, id, member)]);
      const participant: Participant = {
        id, name, role: 'participant', isYou, joinedAt: member.createdAt, ready,
        version: isOrganizer || isYou ? membershipVersion(member) : undefined,
        ...((isOrganizer || isYou) && !isRemoved && member.dropoutRequest && { dropoutRequest: member.dropoutRequest }),
      };
      return { participant, removed: isRemoved };
    }));
    for (const entry of entries) (entry.removed ? removed : participants).push(entry.participant);
  }
  if (assignmentVersion !== undefined && (participants.length !== record.exchange.participants || await readAssignmentVersion(record) !== assignmentVersion)) return membershipChanged;
  const readyCount = participants.filter(({ ready }) => ready).length;
  return { count: record.exchange.participants, readyCount, pendingCount: Math.max(0, record.exchange.participants - readyCount), canManageMembership, participants, removed, ...(assignmentVersion !== undefined && { assignmentVersion }) };
}

export type MembershipAction = 'remove' | 'leave' | 'approve';

export async function changeMembership(
  userId: string, eventId: string, targetId: string, version: string, action: MembershipAction,
): Promise<Failure | undefined> {
  const isLeave = action === 'leave';
  const isApproval = action === 'approve';
  const nextState = isLeave ? 'left' : isApproval ? 'approved' : 'removed';
  const TableName = tableName();

  for (let attempt = 0; attempt < maxTransactionAttempts; attempt += 1) {
    const directId = eventId.length !== 43;
    const ownMembership = directId ? undefined : await getMembership(userId, eventId);
    const key = directId ? eventKey(userId, eventId) : ownMembership?.eventKey;
    const event = key ? await getExchangeRecord(key) : undefined;
    if (!event || (ownMembership && !isLeave && membershipState(ownMembership) !== 'joined')) return eventMissing;
    const isOrganizer = event.eventOwnerId === userId;
    if (isOrganizer && targetId === userId) return { status: 403, message: 'The organizer must stay in their event.' };
    if (!isLeave && !isOrganizer) return { status: 403, message: 'Only the organizer can manage other participants.' };
    if (event.exchange.status !== 'scheduled') return eventClosed;

    const member = isLeave ? ownMembership : await getMembership(targetId, memberEventId(event));
    if (!member || member.eventKey !== event.id) return membershipMissing;
    const state = membershipState(member);
    if (state === nextState) return;
    if (version !== membershipVersion(member) || state !== (isApproval ? 'removed' : 'joined')) return membershipChanged;

    const updated: MembershipRecord = {
      id: member.id, eventKey: member.eventKey, createdAt: member.createdAt, state: nextState, version: randomUUID(),
    };
    const openEvent = {
      TableName, Key: { id: event.id }, ConditionExpression: 'exchange.#status = :scheduled',
      ExpressionAttributeNames: { '#status': 'status' }, ExpressionAttributeValues: { ':scheduled': 'scheduled' },
    };
    const remainingRules = (event.mutualExclusions ?? []).filter(({ firstId, secondId }) => firstId !== targetId && secondId !== targetId);
    const revision = drawRevisionCondition(event);
    const eventChange: Transaction[number] = isApproval ? { ConditionCheck: openEvent } : { Update: {
      ...openEvent, UpdateExpression: 'SET exchange.participants = exchange.participants - :one, drawRevision = :nextDrawRevision, mutualExclusions = :rules, exchange.exclusions = :ruleCount',
      ConditionExpression: `${openEvent.ConditionExpression} AND exchange.participants > :one AND ${revision.expression}`,
      ExpressionAttributeValues: { ...openEvent.ExpressionAttributeValues, ...revision.values, ':one': 1, ':nextDrawRevision': randomUUID(), ':rules': remainingRules, ':ruleCount': remainingRules.length },
    } };
    if (await writeTransaction([
      { Put: { TableName, Item: updated, ...membershipCondition(member) } },
      eventChange,
      ...(!isApproval ? await championshipDeparture(event, targetId) : []),
    ])) {
      if (!isApproval) await notifyChampionshipMembership(event);
      return;
    }
  }
  return membershipChanged;
}

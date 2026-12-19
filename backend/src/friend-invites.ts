import { createHash, randomUUID } from 'node:crypto';
import { GetCommand } from '@aws-sdk/lib-dynamodb';
import { readFriendship } from './connections.ts';
import type { DirectInvite, InviteAction } from './direct-messages-contract.ts';
import { db, getExchangeRecord, getMembership, maxTransactionAttempts, memberEventId, membershipCondition, membershipKey, membershipState, registrationStateOf, tableName, writeTransaction, type ExchangeRecord, type MembershipRecord, type Transaction } from './exchanges.ts';
import { acceptingRegistrations } from './invitations.ts';

type Failure = { statusCode: 403 | 404 | 409; message: string };
type InviteState = 'pending' | 'accepted' | 'declined';

// One record per invitation message. Internal event keys and both user IDs never leave Lambda.
export type InviteRecord = {
  id: string;
  inviteId: string;
  eventKey: string;
  publicEventId: string;
  eventName: string;
  budget: number;
  drawDate: string;
  senderId: string;
  recipientId: string;
  state: InviteState;
  createdAt: string;
  updatedAt: string;
};

const missing: Failure = { statusCode: 404, message: 'This invitation is unavailable.' };
const notFriends: Failure = { statusCode: 404, message: 'You can only respond to invitations from your friends.' };
const eventGone: Failure = { statusCode: 409, message: 'This event is no longer accepting participants.' };
const registrationClosed: Failure = { statusCode: 409, message: 'Registration for this event is closed.' };
const changed: Failure = { statusCode: 409, message: 'The event or invitation just changed. Try again.' };
const uuid = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/;

export function isInviteId(value: unknown): value is string {
  return typeof value === 'string' && uuid.test(value);
}

export function parseInviteAction(body: Record<string, unknown> | null): InviteAction | undefined {
  const action = body?.action;
  return action === 'accept' || action === 'decline' ? action : undefined;
}

export function inviteKey(inviteId: string): string {
  return `FRIEND_INVITE#${inviteId}`;
}

// Prevents inviting the same friend to the same event twice while the first invitation is waiting.
export function inviteGuardKey(eventKey: string, recipientId: string): string {
  return `FRIEND_INVITE_PENDING#${createHash('sha256').update(JSON.stringify([eventKey, recipientId])).digest('base64url')}`;
}

export async function readInvite(inviteId: string): Promise<InviteRecord | undefined> {
  const { Item } = await db.send(new GetCommand({ TableName: tableName(), Key: { id: inviteKey(inviteId) }, ConsistentRead: true }));
  return Item as InviteRecord | undefined;
}

function joinable(event?: ExchangeRecord): event is ExchangeRecord {
  return Boolean(event && event.exchange.status === 'scheduled' && registrationStateOf(event) === 'open');
}

function viewOf(record: InviteRecord, viewerId: string, event?: ExchangeRecord): DirectInvite {
  const status = record.state !== 'pending' ? record.state : joinable(event) ? 'pending' : 'unavailable';
  const eventId = viewerId === record.senderId ? record.publicEventId : record.state === 'accepted' ? memberEventId({ id: record.eventKey }) : undefined;
  return {
    id: record.inviteId, eventName: record.eventName, budget: record.budget, drawDate: record.drawDate, status,
    canRespond: viewerId === record.recipientId && status === 'pending', ...(eventId && { eventId }),
  };
}

export async function inviteView(record: InviteRecord, viewerId: string): Promise<DirectInvite> {
  return viewOf(record, viewerId, record.state === 'pending' ? await getExchangeRecord(record.eventKey) : undefined);
}

export async function inviteViews(viewerId: string, inviteIds: string[]): Promise<Map<string, DirectInvite>> {
  const views = new Map<string, DirectInvite>();
  const records = await Promise.all([...new Set(inviteIds)].map(readInvite));
  await Promise.all(records.map(async (record) => {
    if (record && (record.senderId === viewerId || record.recipientId === viewerId)) views.set(record.inviteId, await inviteView(record, viewerId));
  }));
  return views;
}

function settle(record: InviteRecord, state: Exclude<InviteState, 'pending'>): Transaction {
  const TableName = tableName();
  return [
    { Update: {
      TableName, Key: { id: record.id }, UpdateExpression: 'SET #state = :next, updatedAt = :now',
      ConditionExpression: '#state = :pending', ExpressionAttributeNames: { '#state': 'state' },
      ExpressionAttributeValues: { ':next': state, ':pending': 'pending', ':now': new Date().toISOString() },
    } },
    { Delete: { TableName, Key: { id: inviteGuardKey(record.eventKey, record.recipientId) } } },
  ];
}

export async function respondToInvite(userId: string, friendId: string, inviteId: string, action: InviteAction): Promise<{ invite: DirectInvite } | Failure> {
  if (!(await readFriendship(userId, friendId))) return notFriends;
  const TableName = tableName();
  for (let attempt = 0; attempt < maxTransactionAttempts; attempt++) {
    const record = await readInvite(inviteId);
    if (!record || record.recipientId !== userId || record.senderId !== friendId) return missing;
    const target: InviteState = action === 'accept' ? 'accepted' : 'declined';
    if (record.state !== 'pending') {
      // Answering twice the same way is harmless; changing an answer is not allowed.
      return record.state === target ? { invite: await inviteView(record, userId) } : { statusCode: 409, message: `You already ${record.state} this invitation.` };
    }

    if (action === 'decline') {
      if (await writeTransaction(settle(record, 'declined'))) return { invite: await inviteView({ ...record, state: 'declined' }, userId) };
      continue;
    }

    const event = await getExchangeRecord(record.eventKey);
    if (!event || event.exchange.status !== 'scheduled') return eventGone;
    const eventId = memberEventId(event);
    const previous = await getMembership(userId, eventId);
    if (previous && membershipState(previous) === 'joined') {
      // They already joined another way, such as the invitation link.
      if (await writeTransaction(settle(record, 'accepted'))) return { invite: await inviteView({ ...record, state: 'accepted' }, userId) };
      continue;
    }
    if (registrationStateOf(event) === 'closed') return registrationClosed;
    if (previous && membershipState(previous) === 'removed') {
      return { statusCode: 403, message: 'Ask the organizer to approve your return before accepting this invitation.' };
    }

    const membership: MembershipRecord = {
      id: membershipKey(userId, eventId), eventOwnerId: userId, createdAt: new Date().toISOString(), eventKey: event.id, state: 'joined', version: randomUUID(),
    };
    // Joining, the participant count and the invitation's new state commit together or not at all.
    if (await writeTransaction([
      { Put: { TableName, Item: membership, ...(previous ? membershipCondition(previous) : { ConditionExpression: 'attribute_not_exists(id)' }) } },
      { Update: {
        TableName, Key: { id: event.id },
        UpdateExpression: 'SET exchange.participants = exchange.participants + :one, drawRevision = :nextDrawRevision',
        ConditionExpression: acceptingRegistrations,
        ExpressionAttributeNames: { '#status': 'status' },
        ExpressionAttributeValues: { ':one': 1, ':scheduled': 'scheduled', ':open': 'open', ':nextDrawRevision': randomUUID() },
      } },
      ...settle(record, 'accepted'),
    ])) return { invite: await inviteView({ ...record, state: 'accepted' }, userId) };
  }
  return changed;
}

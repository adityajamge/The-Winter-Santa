import { randomUUID } from 'node:crypto';
import type { ExclusionRule, RecipientDetails, SavedExchange } from './exchanges-contract.ts';
import { assignmentVersion, drawKey, drawRevisionCondition, eventKey, exchangeForUser, getAccessibleExchange, getExchangeRecord, getMembership, maxTransactionAttempts, memberEventId, membershipState, readAssignmentVersion, readDrawRecord, readEventMemberships, registrationStateOf, tableName, writeTransaction, type DrawRecord, type ExchangeRecord } from './exchanges.ts';
import { matchParticipants } from './matching.ts';
import { participantName } from './participants.ts';
import { readAssignedWishlist } from './wishlists.ts';

type Failure = { statusCode: 404 | 409; message: string };

const missing: Failure = { statusCode: 404, message: 'Event not found.' };
const locked: Failure = { statusCode: 409, message: 'Exclusions can only be managed before the draw.' };
const changed: Failure = { statusCode: 409, message: 'The participant roster or exclusions changed. Refresh the event and try again.' };

export function parseExclusion(body: Record<string, unknown> | null): ExclusionRule | undefined {
  const { firstId, secondId } = body ?? {};
  const subjectPattern = /^[a-zA-Z0-9._@+-]{1,128}$/;
  if (typeof firstId !== 'string' || typeof secondId !== 'string' || firstId === secondId
    || !subjectPattern.test(firstId) || !subjectPattern.test(secondId)) return;
  return firstId < secondId ? { firstId, secondId } : { firstId: secondId, secondId: firstId };
}

function samePair(first: ExclusionRule, second: ExclusionRule): boolean {
  return first.firstId === second.firstId && first.secondId === second.secondId;
}

async function isJoined(record: ExchangeRecord, id: string): Promise<boolean> {
  if (id === record.eventOwnerId) return true;
  const membership = await getMembership(id, memberEventId(record));
  return Boolean(membership && membership.eventKey === record.id && membershipState(membership) === 'joined');
}

export async function listExclusions(ownerId: string, eventId: string): Promise<ExclusionRule[] | Failure> {
  const event = await getExchangeRecord(eventKey(ownerId, eventId));
  if (!event) return missing;
  if (event.exchange.status !== 'scheduled') return locked;
  return event.mutualExclusions ?? [];
}

export async function changeExclusion(ownerId: string, eventId: string, rule: ExclusionRule, add: boolean): Promise<ExclusionRule[] | Failure> {
  const TableName = tableName();
  const id = eventKey(ownerId, eventId);
  for (let attempt = 0; attempt < maxTransactionAttempts; attempt++) {
    const event = await getExchangeRecord(id);
    if (!event) return missing;
    if (event.exchange.status !== 'scheduled') return locked;
    const current = event.mutualExclusions ?? [];
    const exists = current.some((pair) => samePair(pair, rule));
    if (add && exists) return { statusCode: 409, message: 'This mutual exclusion already exists.' };
    if (!add && !exists) return { statusCode: 404, message: 'Exclusion not found.' };
    if (add && !(await Promise.all([isJoined(event, rule.firstId), isJoined(event, rule.secondId)])).every(Boolean)) {
      return { statusCode: 409, message: 'Both people must currently belong to this event.' };
    }
    const rules = add ? [...current, rule] : current.filter((pair) => !samePair(pair, rule));
    // Leave space for the event metadata within DynamoDB's 400 KB item limit.
    if (Buffer.byteLength(JSON.stringify(rules)) > 350_000) return { statusCode: 409, message: 'This event has reached the exclusion storage limit.' };
    const revision = drawRevisionCondition(event);
    if (await writeTransaction([{ Update: {
      TableName, Key: { id },
      UpdateExpression: 'SET mutualExclusions = :rules, exchange.exclusions = :count, drawRevision = :nextRevision',
      ConditionExpression: `exchange.#status = :scheduled AND ${revision.expression}`,
      ExpressionAttributeNames: { '#status': 'status' },
      ExpressionAttributeValues: { ...revision.values, ':scheduled': 'scheduled', ':rules': rules, ':count': rules.length, ':nextRevision': randomUUID() },
    } }])) return rules;
  }
  return changed;
}

export async function runDraw(ownerId: string, eventId: string): Promise<SavedExchange | Failure> {
  const event = await getExchangeRecord(eventKey(ownerId, eventId));
  if (!event) return missing;
  if (event.exchange.status !== 'scheduled') return { statusCode: 409, message: 'This event is no longer awaiting a draw.' };
  if (registrationStateOf(event) !== 'closed') return { statusCode: 409, message: 'Close registration before starting the draw.' };
  if (event.exchange.participants < 3) return { statusCode: 409, message: 'At least three active participants are required.' };

  const memberships = await readEventMemberships(event);
  const ids = [event.eventOwnerId, ...memberships.filter((member) => membershipState(member) === 'joined').map((member) => member.id.split('#')[1])];
  // A secondary index can lag. Check the count and atomically verify the revision at commit.
  if (ids.length !== event.exchange.participants || new Set(ids).size !== ids.length) return changed;
  const assignments = matchParticipants(ids, event.mutualExclusions ?? []);
  if (!assignments) return { statusCode: 409, message: 'No valid Secret Santa matching exists. Remove or adjust exclusions and try again.' };

  const drawnAt = new Date().toISOString();
  const draw: DrawRecord = {
    id: drawKey(event), eventKey: event.id, drawnAt, version: 1, trackingRevision: 0,
    assignments: assignments.map((assignment) => ({ ...assignment, giftTracking: { status: 'PENDING', revision: 0 } })),
  };
  if (Buffer.byteLength(JSON.stringify(draw)) > 350_000) return { statusCode: 409, message: 'This event is too large for a single atomic draw.' };
  const TableName = tableName();
  const revision = drawRevisionCondition(event);
  if (!await writeTransaction([
    { Put: { TableName, Item: draw, ConditionExpression: 'attribute_not_exists(id)' } },
    { Update: {
      TableName, Key: { id: event.id },
      UpdateExpression: 'SET exchange.#status = :active, exchange.registrationState = :closed, drawRevision = :nextRevision',
      ConditionExpression: `exchange.#status = :scheduled AND exchange.registrationState = :closed AND exchange.participants = :count AND ${revision.expression}`,
      ExpressionAttributeNames: { '#status': 'status' },
      ExpressionAttributeValues: {
        ...revision.values, ':scheduled': 'scheduled', ':active': 'active', ':closed': 'closed', ':count': ids.length, ':nextRevision': randomUUID(),
      },
    } },
  ])) return { statusCode: 409, message: 'The draw or event changed while the request was running. Refresh Event Details.' };

  return { ...exchangeForUser({ ...event, exchange: { ...event.exchange, status: 'active', registrationState: 'closed' } }, ownerId), assignmentVersion: 1, giftRevision: 0 };
}

export async function getRecipient(userId: string, eventId: string): Promise<RecipientDetails | Failure> {
  for (let attempt = 0; attempt < maxTransactionAttempts; attempt++) {
    const access = await getAccessibleExchange(userId, eventId);
    if (!access) return missing;
    const { record } = access;
    if (record.exchange.status !== 'active' && record.exchange.status !== 'completed') return { statusCode: 409, message: 'Your recipient becomes available after a successful draw.' };
    const draw = await readDrawRecord(record);
    if (!draw) return { statusCode: 409, message: 'No successful draw has been saved for this event.' };
    const version = assignmentVersion(draw);
    const assignment = draw.assignments.find(({ santaId }) => santaId === userId);
    if (!assignment || assignment.recipientId === userId) return { statusCode: 404, message: 'No recipient is assigned to you.' };
    const proof = { santaId: userId, recipientId: assignment.recipientId, eventKey: record.id };
    const wishlist = await readAssignedWishlist(record, userId, proof);
    const name = wishlist && await participantName(assignment.recipientId, assignment.recipientId === record.eventOwnerId ? 'organizer' : 'participant');
    // Revalidate the private assignment after reading the wishlist and name. A repair
    // can revoke this giver's access while either read is in progress.
    if (await readAssignmentVersion(record) !== version) continue;
    if (!wishlist || !name) return { statusCode: 404, message: 'Your recipient is unavailable.' };
    return { name, budget: record.exchange.budget, wishlist, assignmentVersion: version, ...(assignment.recipientChange && { recipientChange: assignment.recipientChange }) };
  }
  return { statusCode: 409, message: 'Your assignment changed while loading. Try revealing it again.' };
}

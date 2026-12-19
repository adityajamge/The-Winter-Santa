import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { GetCommand } from '@aws-sdk/lib-dynamodb';
import type { Invitation, InvitationPreview } from './exchanges-contract.ts';
import { db, eventKey, getExchangeRecord, getMembership, maxTransactionAttempts, memberEventId, membershipCondition, membershipKey, membershipState, registrationStateOf, tableName, writeTransaction, type ExchangeRecord, type MembershipRecord, type Transaction } from './exchanges.ts';

const invitationLifetime = 7 * 24 * 60 * 60 * 1000;
type Failure = { status: 403 | 404 | 409 | 410; message: string };
type InvitationLookup = { id: string; eventKey: string };

const eventMissing: Failure = { status: 404, message: 'Event not found.' };
const linkMissing: Failure = { status: 404, message: 'This invitation is invalid or has been revoked.' };
const linkExpired: Failure = { status: 410, message: 'This invitation has expired. Ask the organizer for a new link.' };
const eventClosed: Failure = { status: 409, message: 'This event is closed to new participants.' };
const eventCancelled: Failure = { status: 410, message: 'The organizer cancelled this event.' };
const registrationClosed: Failure = { status: 409, message: 'Registration for this event is closed.' };
const concurrentChange: Failure = { status: 409, message: 'The event or invitation just changed. Try again.' };

// Older events have no registration state and are open while scheduled.
export const acceptingRegistrations = 'exchange.#status = :scheduled AND (attribute_not_exists(exchange.registrationState) OR exchange.registrationState = :open)';

function invitationKey(token: string): string {
  return `INVITE#${createHash('sha256').update(token).digest('hex')}`;
}

export async function issueInvitation(ownerId: string, eventId: string, regenerate: boolean): Promise<Invitation | Failure> {
  const id = eventKey(ownerId, eventId);
  const TableName = tableName();
  for (let attempt = 0; attempt < maxTransactionAttempts; attempt += 1) {
    const event = await getExchangeRecord(id);
    if (!event) return eventMissing;
    if (event.exchange.status === 'cancelled') return eventCancelled;
    if (event.exchange.status !== 'scheduled') return eventClosed;
    if (registrationStateOf(event) === 'closed') return registrationClosed;

    const now = Date.now();
    const previous = event.invitation;
    if (!regenerate && previous && previous.expiresAt > now) {
      return { token: previous.token, expiresAt: new Date(previous.expiresAt).toISOString() };
    }

    const invitation = { token: randomBytes(32).toString('base64url'), expiresAt: now + invitationLifetime };
    const lookup: InvitationLookup = { id: invitationKey(invitation.token), eventKey: id };
    const transaction: Transaction = [
      { Put: { TableName, Item: lookup, ConditionExpression: 'attribute_not_exists(id)' } },
      { Update: {
        TableName, Key: { id }, UpdateExpression: 'SET invitation = :invitation',
        ConditionExpression: `${acceptingRegistrations} AND ${previous ? 'invitation.#token = :previous' : 'attribute_not_exists(invitation)'}`,
        ExpressionAttributeNames: { '#status': 'status', ...(previous && { '#token': 'token' }) },
        ExpressionAttributeValues: { ':invitation': invitation, ':scheduled': 'scheduled', ':open': 'open', ...(previous && { ':previous': previous.token }) },
      } },
    ];
    if (previous) transaction.push({ Delete: { TableName, Key: { id: invitationKey(previous.token) } } });

    if (await writeTransaction(transaction)) {
      return { token: invitation.token, expiresAt: new Date(invitation.expiresAt).toISOString() };
    }
  }
  return concurrentChange;
}

export async function revokeInvitation(ownerId: string, eventId: string): Promise<Failure | undefined> {
  const id = eventKey(ownerId, eventId);
  const TableName = tableName();
  for (let attempt = 0; attempt < maxTransactionAttempts; attempt += 1) {
    const event = await getExchangeRecord(id);
    if (!event) return eventMissing;
    if (!event.invitation) return;

    const { token } = event.invitation;
    if (await writeTransaction([
      { Update: {
        TableName, Key: { id }, UpdateExpression: 'REMOVE invitation',
        ConditionExpression: 'invitation.#token = :token',
        ExpressionAttributeNames: { '#token': 'token' }, ExpressionAttributeValues: { ':token': token },
      } },
      { Delete: { TableName, Key: { id: invitationKey(token) } } },
    ])) return;
  }
  return concurrentChange;
}

async function resolveInvitation(token: string): Promise<{ event: ExchangeRecord; expiresAt: number } | Failure> {
  const { Item } = await db.send(new GetCommand({
    TableName: tableName(), Key: { id: invitationKey(token) }, ConsistentRead: true,
  }));
  if (!Item) return linkMissing;

  const event = await getExchangeRecord((Item as InvitationLookup).eventKey);
  if (!event?.invitation || event.invitation.token !== token) return linkMissing;
  if (event.invitation.expiresAt <= Date.now()) return linkExpired;
  if (event.exchange.status === 'cancelled') return eventCancelled;
  if (event.exchange.status !== 'scheduled') return eventClosed;
  return { event, expiresAt: event.invitation.expiresAt };
}

export async function previewInvitation(token: string): Promise<InvitationPreview | Failure> {
  const invitation = await resolveInvitation(token);
  if ('status' in invitation) return invitation;
  const { name, budget, drawDate } = invitation.event.exchange;
  return { name, budget, drawDate, expiresAt: new Date(invitation.expiresAt).toISOString(), registrationState: registrationStateOf(invitation.event) };
}

export async function joinInvitation(userId: string, token: string): Promise<{ eventId: string } | Failure> {
  const TableName = tableName();
  for (let attempt = 0; attempt < maxTransactionAttempts; attempt += 1) {
    const invitation = await resolveInvitation(token);
    if ('status' in invitation) return invitation;
    const { event } = invitation;
    if (event.eventOwnerId === userId) return { eventId: event.exchange.id };

    const eventId = memberEventId(event);
    const previous = await getMembership(userId, eventId);
    if (previous && membershipState(previous) === 'joined') return { eventId };
    if (registrationStateOf(event) === 'closed') return registrationClosed;
    if (previous && membershipState(previous) === 'removed') {
      return { status: 403, message: 'Ask the organizer to approve your rejoin before using the invitation link.' };
    }

    const membership: MembershipRecord = {
      id: membershipKey(userId, eventId), eventOwnerId: userId, createdAt: new Date().toISOString(), eventKey: event.id,
      state: 'joined', version: randomUUID(),
    };
    if (await writeTransaction([
      { Put: { TableName, Item: membership, ...(previous ? membershipCondition(previous) : { ConditionExpression: 'attribute_not_exists(id)' }) } },
      { Update: {
        TableName, Key: { id: event.id },
        UpdateExpression: 'SET exchange.participants = exchange.participants + :one, drawRevision = :nextDrawRevision',
        ConditionExpression: `${acceptingRegistrations} AND invitation.#token = :token AND invitation.expiresAt > :now`,
        ExpressionAttributeNames: { '#status': 'status', '#token': 'token' },
        ExpressionAttributeValues: { ':one': 1, ':scheduled': 'scheduled', ':open': 'open', ':token': token, ':now': Date.now(), ':nextDrawRevision': randomUUID() },
      } },
    ])) return { eventId };
  }
  return concurrentChange;
}

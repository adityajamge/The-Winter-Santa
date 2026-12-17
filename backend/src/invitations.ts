import { createHash, randomBytes } from 'node:crypto';
import { TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import { GetCommand, TransactWriteCommand, type TransactWriteCommandInput } from '@aws-sdk/lib-dynamodb';
import type { Invitation, InvitationPreview } from './exchanges-contract.ts';
import { db, eventKey, getExchangeRecord, getMembership, memberEventId, membershipKey, tableName, type ExchangeRecord, type MembershipRecord } from './exchanges.ts';

const invitationLifetime = 7 * 24 * 60 * 60 * 1000;
const maxAttempts = 4;

type Failure = { status: 404 | 409 | 410; message: string };
type InvitationLookup = { id: string; eventKey: string };
type Transaction = NonNullable<TransactWriteCommandInput['TransactItems']>;

const eventMissing: Failure = { status: 404, message: 'Event not found.' };
const linkMissing: Failure = { status: 404, message: 'This invitation is invalid or has been revoked.' };
const linkExpired: Failure = { status: 410, message: 'This invitation has expired. Ask the organizer for a new link.' };
const eventClosed: Failure = { status: 409, message: 'This event is closed to new participants.' };
const concurrentChange: Failure = { status: 409, message: 'The event or invitation just changed. Try again.' };

function invitationKey(token: string): string {
  return `INVITE#${createHash('sha256').update(token).digest('hex')}`;
}

async function writeTransaction(items: Transaction): Promise<boolean> {
  try {
    await db.send(new TransactWriteCommand({ TransactItems: items }));
    return true;
  } catch (error) {
    if (!(error instanceof TransactionCanceledException) || error.CancellationReasons?.some(({ Code }) => (
      Code && !['None', 'ConditionalCheckFailed', 'TransactionConflict'].includes(Code)
    ))) throw error;

    // Concurrent joins and invitations can update the same event item.
    await new Promise((resolve) => setTimeout(resolve, 20 + Math.random() * 40));
    return false;
  }
}

export async function issueInvitation(ownerId: string, eventId: string, regenerate: boolean): Promise<Invitation | Failure> {
  const id = eventKey(ownerId, eventId);
  const TableName = tableName();
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const event = await getExchangeRecord(id);
    if (!event) return eventMissing;
    if (event.exchange.status !== 'scheduled') return eventClosed;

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
        ConditionExpression: `exchange.#status = :scheduled AND ${previous ? 'invitation.#token = :previous' : 'attribute_not_exists(invitation)'}`,
        ExpressionAttributeNames: { '#status': 'status', ...(previous && { '#token': 'token' }) },
        ExpressionAttributeValues: { ':invitation': invitation, ':scheduled': 'scheduled', ...(previous && { ':previous': previous.token }) },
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
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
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
  if (event.exchange.status !== 'scheduled') return eventClosed;
  return { event, expiresAt: event.invitation.expiresAt };
}

export async function previewInvitation(token: string): Promise<InvitationPreview | Failure> {
  const invitation = await resolveInvitation(token);
  if ('status' in invitation) return invitation;
  const { name, budget, drawDate } = invitation.event.exchange;
  return { name, budget, drawDate, expiresAt: new Date(invitation.expiresAt).toISOString() };
}

export async function joinInvitation(userId: string, token: string): Promise<{ eventId: string } | Failure> {
  const TableName = tableName();
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const invitation = await resolveInvitation(token);
    if ('status' in invitation) return invitation;
    const { event } = invitation;
    if (event.eventOwnerId === userId) return { eventId: event.exchange.id };

    const eventId = memberEventId(event);
    if (await getMembership(userId, eventId)) return { eventId };

    const membership: MembershipRecord = {
      id: membershipKey(userId, eventId), eventOwnerId: userId, createdAt: new Date().toISOString(), eventKey: event.id,
    };
    if (await writeTransaction([
      { Put: { TableName, Item: membership, ConditionExpression: 'attribute_not_exists(id)' } },
      { Update: {
        TableName, Key: { id: event.id },
        UpdateExpression: 'SET exchange.participants = exchange.participants + :one',
        ConditionExpression: 'exchange.#status = :scheduled AND invitation.#token = :token AND invitation.expiresAt > :now',
        ExpressionAttributeNames: { '#status': 'status', '#token': 'token' },
        ExpressionAttributeValues: { ':one': 1, ':scheduled': 'scheduled', ':token': token, ':now': Date.now() },
      } },
    ])) return { eventId };
  }
  return concurrentChange;
}

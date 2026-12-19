import { createHash, randomUUID } from 'node:crypto';
import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import { GetCommand, PutCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { isChatCursor } from './chat.ts';
import { listConnections, readFriendship, type Friendship } from './connections.ts';
import { directMessageLimits, type DirectConversation, type DirectMessage, type DirectThread, type MarkDirectRead, type SendDirectMessage } from './direct-messages-contract.ts';
import { membersByEventIndex } from './exchanges-contract.ts';
import { db, maxTransactionAttempts, tableName, writeTransaction, type Transaction } from './exchanges.ts';

type Failure = { statusCode: 400 | 404 | 409; message: string };
type StoredMessage = { id: string; eventKey: string; createdAt: string; publicId: string; sentAt: string; senderId: string; text: string };

const unavailable: Failure = { statusCode: 404, message: 'You can only message people who are currently your friends.' };
const changed: Failure = { statusCode: 409, message: 'Your friendship changed. Refresh and try again.' };
const uuid = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/;
const maxConversations = 100;
const unreadCap = 99;

function digest(...parts: string[]): string {
  return createHash('sha256').update(JSON.stringify(parts)).digest('base64url');
}

// The same key for both people; each sees only a thread with an accepted, unblocked friend.
function threadKey(first: string, second: string): string {
  return `DM#${digest(...[first, second].sort())}`;
}

function readKey(ownerId: string, peerId: string): string {
  return `DM_READ#${digest(ownerId, peerId)}`;
}

export function isFriendId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9._@+-]{1,128}$/.test(value);
}

export function parseDirectMessage(body: Record<string, unknown> | null): SendDirectMessage | undefined {
  const { requestId, text } = body ?? {};
  if (typeof requestId !== 'string' || !uuid.test(requestId) || typeof text !== 'string') return;
  const message = text.trim();
  if (!message || message.length > directMessageLimits.text) return;
  return { requestId, text: message };
}

export function parseDirectRead(body: Record<string, unknown> | null): MarkDirectRead | undefined {
  const { readThrough } = body ?? {};
  return typeof readThrough === 'string' && isChatCursor(readThrough) ? { readThrough } : undefined;
}

function visibleMessage(message: StoredMessage, userId: string): DirectMessage {
  return { id: message.publicId, sentAt: message.sentAt, text: message.text, isYou: message.senderId === userId };
}

async function queryThread(key: string, options: { before?: string; after?: string; limit: number }): Promise<StoredMessage[]> {
  const range = options.before ? ' AND createdAt < :before' : options.after ? ' AND createdAt > :after' : '';
  const { Items } = await db.send(new QueryCommand({
    TableName: tableName(), IndexName: membersByEventIndex,
    KeyConditionExpression: `eventKey = :thread${range}`,
    ExpressionAttributeValues: { ':thread': key, ...(options.before && { ':before': options.before }), ...(options.after && { ':after': options.after }) },
    ScanIndexForward: false, Limit: options.limit,
  }));
  return (Items ?? []) as StoredMessage[];
}

async function readThrough(userId: string, peerId: string): Promise<string | undefined> {
  const { Item } = await db.send(new GetCommand({ TableName: tableName(), Key: { id: readKey(userId, peerId) } }));
  return typeof Item?.readThrough === 'string' ? Item.readThrough : undefined;
}

async function summarize(userId: string, friend: Friendship['friend']): Promise<DirectConversation> {
  const key = threadKey(userId, friend.id);
  const [latest] = await queryThread(key, { limit: 1 });
  let unread = 0;
  if (latest) {
    const after = await readThrough(userId, friend.id);
    const newer = after ? await queryThread(key, { after, limit: unreadCap + 1 }) : await queryThread(key, { limit: unreadCap + 1 });
    unread = Math.min(unreadCap, newer.filter((message) => message.senderId !== userId).length);
  }
  return { friendId: friend.id, name: friend.name, ...(friend.handle && { handle: friend.handle }), unread, ...(latest && { lastMessage: visibleMessage(latest, userId) }) };
}

export async function listConversations(userId: string): Promise<DirectConversation[]> {
  const friends = (await listConnections(userId)).filter(({ status }) => status === 'connected').slice(0, maxConversations);
  const conversations = await Promise.all(friends.map(({ id, name, handle }) => summarize(userId, { id, name, ...(handle && { handle }) })));
  return conversations.sort((a, b) => (b.lastMessage?.sentAt ?? '').localeCompare(a.lastMessage?.sentAt ?? '') || a.name.localeCompare(b.name));
}

export async function getDirectThread(userId: string, friendId: string, before?: string): Promise<DirectThread | Failure> {
  const friendship = await readFriendship(userId, friendId);
  if (!friendship) return unavailable;
  const records = await queryThread(threadKey(userId, friendId), { before, limit: directMessageLimits.pageSize + 1 });
  const page = records.slice(0, directMessageLimits.pageSize);
  const { friend } = friendship;
  return {
    friendId: friend.id, name: friend.name, ...(friend.handle && { handle: friend.handle }),
    messages: page.slice().reverse().map((message) => visibleMessage(message, userId)),
    ...(records.length > directMessageLimits.pageSize && { before: page.at(-1)!.createdAt }),
  };
}

export async function sendDirectMessage(userId: string, friendId: string, input: SendDirectMessage): Promise<{ message: DirectMessage } | Failure> {
  const TableName = tableName();
  const key = threadKey(userId, friendId);
  for (let attempt = 0; attempt < maxTransactionAttempts; attempt++) {
    const friendship = await readFriendship(userId, friendId);
    if (!friendship) return unavailable;
    const id = `DM_MESSAGE#${digest(key, userId, input.requestId)}`;
    const { Item } = await db.send(new GetCommand({ TableName, Key: { id }, ConsistentRead: true }));
    if (Item) {
      // A retry of a request that already succeeded returns the saved message and never adds another.
      const prior = Item as StoredMessage;
      return prior.text === input.text && prior.senderId === userId && prior.eventKey === key ? { message: visibleMessage(prior, userId) } : changed;
    }
    const sentAt = new Date().toISOString();
    const publicId = randomUUID();
    const message: StoredMessage = { id, eventKey: key, createdAt: `${sentAt}#${publicId}`, publicId, sentAt, senderId: userId, text: input.text };
    // Both mirrored connection records must still be this same accepted friendship when the message commits.
    const friendshipChecks: Transaction = friendship.recordIds.map((recordId) => ({ ConditionCheck: {
      TableName, Key: { id: recordId }, ConditionExpression: '#revision = :revision AND #state = :connected',
      ExpressionAttributeNames: { '#revision': 'revision', '#state': 'state' }, ExpressionAttributeValues: { ':revision': friendship.revision, ':connected': 'connected' },
    } }));
    if (await writeTransaction([...friendshipChecks, { Put: { TableName, Item: message, ConditionExpression: 'attribute_not_exists(id)' } }])) {
      return { message: visibleMessage(message, userId) };
    }
  }
  return changed;
}

export async function markDirectRead(userId: string, friendId: string, input: MarkDirectRead): Promise<{ readThrough: string } | Failure> {
  if (!(await readFriendship(userId, friendId))) return unavailable;
  try {
    await db.send(new PutCommand({
      TableName: tableName(),
      Item: { id: readKey(userId, friendId), readThrough: input.readThrough, updatedAt: new Date().toISOString() },
      // A delayed request can never move the marker backwards.
      ConditionExpression: 'attribute_not_exists(id) OR readThrough < :cursor',
      ExpressionAttributeValues: { ':cursor': input.readThrough },
    }));
  } catch (error) {
    if (!(error instanceof ConditionalCheckFailedException)) throw error;
  }
  return { readThrough: input.readThrough };
}

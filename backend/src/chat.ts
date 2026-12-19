import { createHash, randomUUID } from 'node:crypto';
import { GetCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { chatChannels, chatLimits, membersByEventIndex, type ChatChannel, type EventChat, type EventChatMessage, type EventChatThread, type SendChatMessage, type SentChatMessage } from './exchanges-contract.ts';
import { assignmentVersion, assignmentVersionCondition, db, getAccessibleExchange, membershipCondition, membershipVersion, readDrawRecord, tableName, writeTransaction, type DrawAssignment, type DrawRecord, type ExchangeRecord, type Transaction } from './exchanges.ts';
import { participantName } from './participants.ts';

type Failure = { statusCode: 404 | 409; message: string };
const missing: Failure = { statusCode: 404, message: 'This event or conversation is unavailable.' };
const changed: Failure = { statusCode: 409, message: 'Your event or assignment changed. Refresh chat and try again.' };
const uuid = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/;

type Access = NonNullable<Awaited<ReturnType<typeof getAccessibleExchange>>>;
type Thread = { channel: ChatChannel; key: string; assignment?: DrawAssignment };
type ChatAccess = Access & { draw?: DrawRecord; threads: Thread[] };
type StoredMessage = {
  id: string;
  eventKey: string;
  createdAt: string;
  publicId: string;
  sentAt: string;
  senderId: string;
  senderName?: string;
  text: string;
};

function digest(...parts: (string | number)[]): string {
  return createHash('sha256').update(JSON.stringify(parts)).digest('base64url');
}

export function isChatChannel(value: unknown): value is ChatChannel {
  return typeof value === 'string' && chatChannels.some((channel) => channel === value);
}

export function isChatCursor(value: string): boolean {
  const [sentAt, id, extra] = value.split('#');
  return extra === undefined && Boolean(id && uuid.test(id) && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(sentAt) && Number.isFinite(Date.parse(sentAt)));
}

export function parseChatMessage(body: Record<string, unknown> | null): SendChatMessage | undefined {
  const { channel, requestId, text, assignmentVersion: version } = body ?? {};
  if (!isChatChannel(channel) || typeof requestId !== 'string' || !uuid.test(requestId) || typeof text !== 'string') return;
  const message = text.trim();
  if (!message || message.length > chatLimits.text) return;
  if (channel !== 'group' && (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1)) return;
  return { channel, requestId, text: message, ...(channel !== 'group' && { assignmentVersion: version as number }) };
}

function availableThreads(record: ExchangeRecord, userId: string, draw?: DrawRecord): Thread[] {
  const threads: Thread[] = [{ channel: 'group', key: `CHAT#${digest(record.id, 'group')}` }];
  if (!draw) return threads;
  const incoming = draw.assignments.find((assignment) => assignment.recipientId === userId);
  const outgoing = draw.assignments.find((assignment) => assignment.santaId === userId);
  // A repaired pair starts a fresh conversation. Unchanged assignments retain their history.
  const threadFor = (channel: 'santa' | 'recipient', assignment: DrawAssignment): Thread => ({
    channel, assignment, key: `CHAT#${digest(record.id, assignment.santaId, assignment.recipientId, assignment.recipientChange?.version ?? 1)}`,
  });
  if (incoming && incoming.santaId !== userId) threads.push(threadFor('santa', incoming));
  if (outgoing && outgoing.recipientId !== userId) threads.push(threadFor('recipient', outgoing));
  return threads;
}

async function resolveAccess(userId: string, eventId: string): Promise<ChatAccess | undefined> {
  const access = await getAccessibleExchange(userId, eventId);
  if (!access) return;
  const { record } = access;
  const drawn = record.exchange.status === 'active' || record.exchange.status === 'completed';
  const draw = drawn ? await readDrawRecord(record) : undefined;
  return { ...access, draw, threads: availableThreads(record, userId, draw) };
}

function canWrite(access: ChatAccess): boolean {
  return access.record.exchange.status === 'scheduled' || access.record.exchange.status === 'active';
}

function snapshotVersion(access: ChatAccess): number | undefined {
  return access.draw ? assignmentVersion(access.draw) : undefined;
}

function sameAccess(previous: ChatAccess, current: ChatAccess): boolean {
  return previous.record.id === current.record.id && previous.record.exchange.status === current.record.exchange.status
    && snapshotVersion(previous) === snapshotVersion(current)
    && (previous.membership ? Boolean(current.membership && membershipVersion(previous.membership) === membershipVersion(current.membership)) : !current.membership);
}

// Only this projection is returned; thread keys, membership IDs and private sender IDs stay in Lambda.
function visibleMessage(message: StoredMessage, userId: string, channel: ChatChannel, recipientName?: string): EventChatMessage {
  const isYou = message.senderId === userId;
  const senderName = isYou ? 'You' : channel === 'santa' ? 'Anonymous Santa' : channel === 'recipient' ? recipientName ?? 'Your recipient' : message.senderName ?? 'Participant';
  return { id: message.publicId, sentAt: message.sentAt, text: message.text, isYou, senderName };
}

async function readThread(thread: Thread, access: ChatAccess, userId: string, before?: string): Promise<EventChatThread> {
  // This partition is separate from every membership partition, despite sharing its existing index.
  const { Items } = await db.send(new QueryCommand({
    TableName: tableName(), IndexName: membersByEventIndex,
    KeyConditionExpression: `eventKey = :thread${before ? ' AND createdAt < :before' : ''}`,
    ExpressionAttributeValues: { ':thread': thread.key, ...(before && { ':before': before }) },
    ScanIndexForward: false, Limit: chatLimits.pageSize + 1,
  }));
  const records = (Items ?? []) as StoredMessage[];
  const page = records.slice(0, chatLimits.pageSize);
  const recipientId = thread.channel === 'recipient' ? thread.assignment?.recipientId : undefined;
  const recipientName = recipientId ? await participantName(recipientId, recipientId === access.record.eventOwnerId ? 'organizer' : 'participant') : undefined;
  const title = thread.channel === 'group' ? 'Event Group Chat' : thread.channel === 'santa' ? 'My Santa' : 'My Recipient';
  const description = thread.channel === 'group' ? `All participants · ${access.record.exchange.participants} members` : thread.channel === 'santa' ? 'Anonymous Santa' : recipientName ?? 'Your recipient';
  return { channel: thread.channel, title, description, messages: page.slice().reverse().map((message) => visibleMessage(message, userId, thread.channel, recipientName)),
    ...(records.length > chatLimits.pageSize && { before: page.at(-1)!.createdAt }) };
}

export async function getEventChat(userId: string, eventId: string, channel?: ChatChannel, before?: string): Promise<EventChat | Failure> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const access = await resolveAccess(userId, eventId);
    if (!access) return missing;
    const threads = channel ? access.threads.filter((thread) => thread.channel === channel) : access.threads;
    if (!threads.length) return missing;
    const views = await Promise.all(threads.map((thread) => readThread(thread, access, userId, before)));
    const latest = await resolveAccess(userId, eventId);
    if (!latest) return missing;
    if (!sameAccess(access, latest)) continue;
    return { threads: views, canWrite: canWrite(latest), ...(latest.draw && { assignmentVersion: assignmentVersion(latest.draw) }) };
  }
  return changed;
}

function writeConditions(access: ChatAccess, thread: Thread): Transaction {
  const TableName = tableName();
  const checks: Transaction = [{ ConditionCheck: {
    TableName, Key: { id: access.record.id }, ConditionExpression: 'exchange.#status = :status',
    ExpressionAttributeNames: { '#status': 'status' }, ExpressionAttributeValues: { ':status': access.record.exchange.status },
  } }];
  if (access.membership) {
    const condition = membershipCondition(access.membership);
    checks.push({ ConditionCheck: {
      TableName, Key: { id: access.membership.id },
      ConditionExpression: `${condition.ConditionExpression} AND eventKey = :event AND (attribute_not_exists(#state) OR #state = :joined)`,
      ExpressionAttributeNames: { ...condition.ExpressionAttributeNames, '#state': 'state' },
      ExpressionAttributeValues: { ...condition.ExpressionAttributeValues, ':event': access.record.id, ':joined': 'joined' },
    } });
  }
  if (thread.assignment && access.draw) {
    const version = assignmentVersionCondition(access.draw);
    checks.push({ ConditionCheck: {
      TableName, Key: { id: access.draw.id }, ConditionExpression: `eventKey = :event AND ${version.expression}`,
      ExpressionAttributeNames: version.names, ExpressionAttributeValues: { ...version.values, ':event': access.record.id },
    } });
  }
  return checks;
}

export async function sendEventChat(userId: string, eventId: string, input: SendChatMessage): Promise<SentChatMessage | Failure> {
  const TableName = tableName();
  for (let attempt = 0; attempt < 3; attempt++) {
    const access = await resolveAccess(userId, eventId);
    if (!access) return missing;
    const thread = access.threads.find(({ channel }) => channel === input.channel);
    if (!thread) return missing;
    const version = snapshotVersion(access);
    if (input.channel !== 'group' && input.assignmentVersion !== version) return changed;
    const id = `CHAT_MESSAGE#${digest(thread.key, userId, input.requestId)}`;
    const { Item } = await db.send(new GetCommand({ TableName, Key: { id }, ConsistentRead: true }));
    if (Item) {
      const prior = Item as StoredMessage;
      if (prior.text !== input.text || prior.senderId !== userId || prior.eventKey !== thread.key) return changed;
      return { channel: input.channel, assignmentVersion: version, message: visibleMessage(prior, userId, input.channel) };
    }
    if (!canWrite(access)) return { statusCode: 409, message: 'Chat is read-only for this event.' };
    const sentAt = new Date().toISOString();
    const publicId = randomUUID();
    const message: StoredMessage = { id, eventKey: thread.key, createdAt: `${sentAt}#${publicId}`, publicId, sentAt, senderId: userId, text: input.text };
    if (thread.channel === 'group') message.senderName = await participantName(userId, access.record.eventOwnerId === userId ? 'organizer' : 'participant');
    if (await writeTransaction([...writeConditions(access, thread), { Put: { TableName, Item: message, ConditionExpression: 'attribute_not_exists(id)' } }])) {
      return { channel: input.channel, assignmentVersion: version, message: visibleMessage(message, userId, input.channel) };
    }
  }
  return changed;
}

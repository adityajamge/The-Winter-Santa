import { createHash, randomUUID } from 'node:crypto';
import { CognitoIdentityProviderClient, ListUsersCommand, type UserType } from '@aws-sdk/client-cognito-identity-provider';
import { GetCommand, paginateQuery } from '@aws-sdk/lib-dynamodb';
import { connectionActions, type Connection, type ConnectionUpdate } from './connections-contract.ts';
import { membersByEventIndex } from './exchanges-contract.ts';
import { db, maxTransactionAttempts, tableName, writeTransaction, type Transaction } from './exchanges.ts';

type Failure = { statusCode: 400 | 404 | 409; message: string };
type Relationship = { state: 'none' | 'pending' | 'connected'; requesterId?: string; blockedBy: string[]; ignoredBy?: string };
type ConnectionRecord = Relationship & { id: string; ownerId: string; peerId: string; peerName: string; peerHandle?: string; revision: string; updatedAt: string; eventKey?: string; createdAt?: string };
type User = { id: string; name: string; handle?: string };

const cognito = new CognitoIdentityProviderClient({});
const unavailable: Failure = { statusCode: 404, message: 'This person is unavailable for connections.' };
const stale: Failure = { statusCode: 409, message: 'This connection changed. Refresh and try again.' };
const uuidPattern = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/;

function hash(...values: string[]) { return createHash('sha256').update(JSON.stringify(values)).digest('base64url'); }
function recordId(ownerId: string, peerId: string) { return `CONNECTION#${hash(ownerId, peerId)}`; }
function indexKey(ownerId: string) { return `CONNECTIONS#${hash(ownerId)}`; }

export function parseConnectionUpdate(body: Record<string, unknown> | null): ConnectionUpdate | undefined {
  const { targetId, action, revision } = body ?? {};
  if (typeof targetId !== 'string' || !/^[a-zA-Z0-9._@+-]{1,128}$/.test(targetId) || !connectionActions.some((value) => value === action)) return;
  if (revision !== undefined && (typeof revision !== 'string' || !uuidPattern.test(revision))) return;
  if (action !== 'request' && action !== 'block' && revision === undefined) return;
  return { targetId, action: action as ConnectionUpdate['action'], ...(typeof revision === 'string' && { revision }) };
}

export function parseConnectionEmail(value: unknown): string | undefined {
  if (typeof value !== 'string') return;
  const email = value.trim();
  if (email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return email;
}

function attribute(user: UserType, name: string) { return user.Attributes?.find((item) => item.Name === name)?.Value?.trim(); }

function userProfile(user: UserType): User | undefined {
  const id = attribute(user, 'sub');
  if (!id || user.Enabled === false || user.UserStatus === 'UNCONFIRMED') return;
  const name = [attribute(user, 'given_name'), attribute(user, 'family_name')].filter(Boolean).join(' ') || attribute(user, 'name') || 'Winter Santa member';
  const handle = attribute(user, 'preferred_username');
  return { id, name, ...(handle && { handle }) };
}

async function searchUser(field: 'sub' | 'email', value: string): Promise<User | undefined> {
  const pool = process.env.USER_POOL_ID;
  if (!pool) throw new Error('USER_POOL_ID is missing.');
  const { Users } = await cognito.send(new ListUsersCommand({ UserPoolId: pool, Filter: `${field} = ${JSON.stringify(value)}`, Limit: 5 }));
  const user = Users?.find((candidate) => candidate.Enabled !== false && candidate.UserStatus !== 'UNCONFIRMED' && attribute(candidate, field) === value);
  return user && userProfile(user);
}

async function readRecord(ownerId: string, peerId: string): Promise<ConnectionRecord | undefined> {
  const { Item } = await db.send(new GetCommand({ TableName: tableName(), Key: { id: recordId(ownerId, peerId) }, ConsistentRead: true }));
  const record = Item as ConnectionRecord | undefined;
  return record?.ownerId === ownerId && record.peerId === peerId ? record : undefined;
}

function visible(record: ConnectionRecord): Connection | undefined {
  let status: Connection['status'];
  if (record.blockedBy.includes(record.ownerId)) status = 'blocked';
  else if (record.blockedBy.length) return;
  else if (record.state === 'connected') status = 'connected';
  else if (record.state === 'pending') status = record.requesterId === record.ownerId ? 'outgoing' : 'incoming';
  else if (record.ignoredBy === record.ownerId) status = 'ignored';
  else status = 'none';
  return { id: record.peerId, name: record.peerName, ...(record.peerHandle && { handle: record.peerHandle }), status, revision: record.revision, updatedAt: record.updatedAt };
}

function makeRecord(owner: User, peer: User, relationship: Relationship, revision: string, updatedAt: string): ConnectionRecord {
  const record: ConnectionRecord = {
    ...relationship, id: recordId(owner.id, peer.id), ownerId: owner.id, peerId: peer.id, peerName: peer.name, ...(peer.handle && { peerHandle: peer.handle }), revision, updatedAt,
  };
  const status = visible(record)?.status;
  // Empty or hidden relationships do not occupy a user's list index.
  if (status && status !== 'none') { record.eventKey = indexKey(owner.id); record.createdAt = updatedAt; }
  return record;
}

export async function listConnections(userId: string): Promise<Connection[]> {
  const connections = new Map<string, Connection>();
  for await (const page of paginateQuery({ client: db, pageSize: 50 }, {
    TableName: tableName(), IndexName: membersByEventIndex,
    KeyConditionExpression: 'eventKey = :key', ExpressionAttributeValues: { ':key': indexKey(userId) }, ScanIndexForward: false,
  })) {
    const records = await Promise.all((page.Items ?? []).filter((item) => item.ownerId === userId && typeof item.peerId === 'string').map((item) => readRecord(userId, item.peerId)));
    for (const record of records) {
      const connection = record && visible(record);
      if (connection && connection.status !== 'none') connections.set(connection.id, connection);
    }
  }
  return [...connections.values()].sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''));
}

export type Friendship = { friend: User; revision: string; recordIds: [string, string] };

// Direct messaging is allowed only between current, unblocked friends. The caller supplies the peer's ID.
export async function readFriendship(userId: string, peerId: string): Promise<Friendship | undefined> {
  if (userId === peerId) return;
  const record = await readRecord(userId, peerId);
  if (!record || record.state !== 'connected' || record.blockedBy.length) return;
  return {
    friend: { id: record.peerId, name: record.peerName, ...(record.peerHandle && { handle: record.peerHandle }) },
    revision: record.revision, recordIds: [recordId(userId, peerId), recordId(peerId, userId)],
  };
}

export async function findConnection(userId: string, email: string): Promise<Connection | null> {
  const target = await searchUser('email', email) ?? (email !== email.toLowerCase() ? await searchUser('email', email.toLowerCase()) : undefined);
  if (!target || target.id === userId) return null;
  const record = await readRecord(userId, target.id);
  if (!record) return { ...target, status: 'none' };
  const connection = visible(record);
  return connection ? { ...connection, name: target.name, ...(target.handle && { handle: target.handle }) } : null;
}

export function parseDiscoveryQuery(value: unknown): string | undefined {
  if (typeof value !== 'string') return;
  const query = value.trim();
  if (parseConnectionEmail(query) || (query.length >= 2 && query.length <= 80 && !/[\u0000-\u001f]/.test(query))) return query;
}

export async function discoverConnections(userId: string, query: string): Promise<Connection[]> {
  const email = parseConnectionEmail(query);
  if (email) {
    const result = await findConnection(userId, email);
    return result ? [result] : [];
  }
  const pool = process.env.USER_POOL_ID;
  if (!pool) throw new Error('USER_POOL_ID is missing.');
  const term = query.replace(/^@/, '').trim();
  if (term.length < 2) return [];
  const tokens = term.split(/\s+/);
  const searches = query.startsWith('@') ? [['preferred_username', term]] : [
    ['given_name', tokens[0]], ['family_name', tokens.at(-1)!], ['name', term], ['preferred_username', term],
  ];
  const pages = await Promise.all(searches.map(([field, prefix]) => cognito.send(new ListUsersCommand({ UserPoolId: pool, Filter: `${field} ^= ${JSON.stringify(prefix)}`, Limit: 10 }))));
  const candidates = new Map<string, User>();
  const normalized = term.toLowerCase();
  for (const page of pages) for (const account of page.Users ?? []) {
    const profile = userProfile(account);
    if (profile && profile.id !== userId && (profile.name.toLowerCase().includes(normalized) || profile.handle?.toLowerCase().startsWith(normalized))) candidates.set(profile.id, profile);
  }
  const matches = await Promise.all([...candidates.values()].slice(0, 20).map(async (target) => {
    const record = await readRecord(userId, target.id);
    if (!record) return { ...target, status: 'none' as const };
    const connection = visible(record);
    return connection ? { ...connection, name: target.name, ...(target.handle && { handle: target.handle }) } : undefined;
  }));
  return matches.filter((match): match is Connection => Boolean(match)).sort((a, b) => a.name.localeCompare(b.name));
}

function transition(userId: string, update: ConnectionUpdate, relationship: Relationship): Relationship | Failure | undefined {
  const { action } = update;
  const ownBlock = relationship.blockedBy.includes(userId);
  if (action === 'block') {
    return ownBlock ? undefined : { state: 'none', blockedBy: [...relationship.blockedBy, userId] };
  }
  if (action === 'unblock') {
    return ownBlock ? { state: 'none', blockedBy: relationship.blockedBy.filter((id) => id !== userId) } : stale;
  }
  if (action === 'dismiss') return relationship.state === 'none' && relationship.ignoredBy === userId && !relationship.blockedBy.length ? { state: 'none', blockedBy: [] } : stale;
  if (ownBlock) return { statusCode: 409, message: 'Unblock this person before connecting.' };
  if (relationship.blockedBy.length) return unavailable;
  if (action === 'request') {
    if (relationship.state !== 'none') return;
    return { state: 'pending', requesterId: userId, blockedBy: [] };
  }
  if (action === 'remove') return relationship.state === 'connected' ? { state: 'none', blockedBy: [] } : stale;
  if (relationship.state !== 'pending') return stale;
  if (action === 'cancel') return relationship.requesterId === userId ? { state: 'none', blockedBy: [] } : stale;
  if (relationship.requesterId === userId) return stale;
  return action === 'accept' ? { state: 'connected', blockedBy: [] } : { state: 'none', blockedBy: [], ignoredBy: userId };
}

export async function updateConnection(userId: string, update: ConnectionUpdate): Promise<Connection | Failure> {
  if (userId === update.targetId) return { statusCode: 400, message: 'You cannot connect with yourself.' };
  const TableName = tableName();
  let target: User | undefined;
  let caller: User | undefined;
  for (let attempt = 0; attempt < maxTransactionAttempts; attempt++) {
    const current = await readRecord(userId, update.targetId);
    if (update.action !== 'request' && update.action !== 'block' && current?.revision !== update.revision) return stale;
    const relationship: Relationship = current ?? { state: 'none', blockedBy: [] };
    const next = transition(userId, update, relationship);
    if (next && 'statusCode' in next) return next;
    if (!next && current) return visible(current) ?? unavailable;
    if (!next) return stale;

    if (!current || update.action === 'request') {
      target ??= await searchUser('sub', update.targetId);
      caller ??= await searchUser('sub', userId);
      if (!target || !caller) return unavailable;
    } else {
      const other = await readRecord(update.targetId, userId);
      if (!other || other.revision !== current.revision) continue;
      target ??= { id: current.peerId, name: current.peerName, ...(current.peerHandle && { handle: current.peerHandle }) };
      caller ??= { id: other.peerId, name: other.peerName, ...(other.peerHandle && { handle: other.peerHandle }) };
    }
    const revision = randomUUID();
    const updatedAt = new Date().toISOString();
    const first = makeRecord(caller, target, next, revision, updatedAt);
    const second = makeRecord(target, caller, next, revision, updatedAt);
    const condition = current ? { ConditionExpression: '#revision = :revision', ExpressionAttributeNames: { '#revision': 'revision' }, ExpressionAttributeValues: { ':revision': current.revision } } : { ConditionExpression: 'attribute_not_exists(id)' };
    const writes: Transaction = [first, second].map((Item) => ({ Put: { TableName, Item, ...condition } }));
    if (await writeTransaction(writes)) {
      // An unblock never tells the caller whether the other person has also blocked them.
      return visible(first) ?? { id: target.id, name: target.name, status: 'none' };
    }
  }
  return stale;
}

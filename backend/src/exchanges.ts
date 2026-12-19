import { createHash } from 'node:crypto';
import { ConditionalCheckFailedException, DynamoDBClient, TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, paginateQuery, PutCommand, TransactWriteCommand, type TransactWriteCommandInput } from '@aws-sdk/lib-dynamodb';
import { eventsOwnerIndex, membersByEventIndex, type AssignmentChangeNotice, type CreateExchangeRequest, type DropoutRequest, type ExclusionRule, type ExchangeDetails, type GiftNotice, type GiftState, type RegistrationState, type SavedExchange } from './exchanges-contract.ts';
import type { Assignment } from './matching.ts';

export type ExchangeRecord = {
  id: string;
  eventOwnerId: string;
  createdAt: string;
  exchange: Omit<ExchangeDetails, 'registrationState'> & { registrationState?: RegistrationState };
  invitation?: { token: string; expiresAt: number };
  mutualExclusions?: ExclusionRule[];
  drawRevision?: string;
};

export type MembershipRecord = {
  id: string;
  eventOwnerId?: string;
  createdAt: string;
  eventKey: string;
  state?: 'joined' | 'left' | 'removed' | 'approved';
  version?: string;
  dropoutRequest?: DropoutRequest;
  departedAt?: string;
};

export type GiftTrackingRecord = GiftState & { noticeRevision?: number };
export type DrawAssignment = Assignment & { recipientChange?: AssignmentChangeNotice; giftTracking?: GiftTrackingRecord; giftWarnings?: GiftNotice[] };
export type DrawRecord = { id: string; eventKey: string; drawnAt: string; version?: number; trackingRevision?: number; giftHistoryVersions?: number[]; assignments: DrawAssignment[] };
export type GiftHistoryRecord = { id: string; eventKey: string; assignmentVersion: number; archivedAt: string; gifts: (Assignment & { tracking: GiftTrackingRecord })[] };

export type Transaction = NonNullable<TransactWriteCommandInput['TransactItems']>;
export const maxTransactionAttempts = 4;

export const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));

export function tableName(): string {
  const name = process.env.EVENTS_TABLE_NAME;
  if (!name) throw new Error('EVENTS_TABLE_NAME is missing.');
  return name;
}

export function eventKey(ownerId: string, eventId: string): string {
  return `EXCHANGE#${ownerId}#${eventId}`;
}

export function membershipKey(userId: string, membershipId: string): string {
  return `MEMBER#${userId}#${membershipId}`;
}

export function memberEventId(record: Pick<ExchangeRecord, 'id'>): string {
  return createHash('sha256').update(record.id).digest('base64url');
}

export function drawKey(record: Pick<ExchangeRecord, 'id'>): string {
  return `DRAW#${memberEventId(record)}`;
}

export function giftHistoryKey(record: Pick<ExchangeRecord, 'id'>, version: number): string {
  return `GIFT_HISTORY#${memberEventId(record)}#${version}`;
}

export function giftTrackingOf(assignment: DrawAssignment): GiftTrackingRecord {
  return assignment.giftTracking ?? { status: 'PENDING', revision: 0 };
}

export function trackingRevision(draw: DrawRecord): number {
  return draw.trackingRevision ?? 0;
}

export function trackingRevisionCondition(draw: DrawRecord) {
  return {
    expression: draw.trackingRevision === undefined ? 'attribute_not_exists(trackingRevision)' : 'trackingRevision = :trackingRevision',
    values: draw.trackingRevision === undefined ? {} : { ':trackingRevision': draw.trackingRevision },
  };
}

export function assignmentVersion(draw: DrawRecord): number {
  return draw.version ?? 1;
}

export function assignmentVersionCondition(draw: DrawRecord) {
  return {
    expression: draw.version === undefined ? 'attribute_not_exists(#drawVersion)' : '#drawVersion = :drawVersion',
    names: { '#drawVersion': 'version' },
    values: draw.version === undefined ? {} : { ':drawVersion': draw.version },
  };
}

export async function readDrawRecord(record: Pick<ExchangeRecord, 'id'>): Promise<DrawRecord | undefined> {
  const { Item } = await db.send(new GetCommand({ TableName: tableName(), Key: { id: drawKey(record) }, ConsistentRead: true }));
  const draw = Item as DrawRecord | undefined;
  return draw?.eventKey === record.id ? draw : undefined;
}

export async function readAssignmentVersion(record: Pick<ExchangeRecord, 'id'>): Promise<number | undefined> {
  const { Item } = await db.send(new GetCommand({ TableName: tableName(), Key: { id: drawKey(record) }, ConsistentRead: true,
    ProjectionExpression: 'id, #drawVersion', ExpressionAttributeNames: { '#drawVersion': 'version' },
  }));
  return Item ? (Item.version as number | undefined) ?? 1 : undefined;
}

export async function getExchangeRecord(id: string): Promise<ExchangeRecord | undefined> {
  const { Item } = await db.send(new GetCommand({ TableName: tableName(), Key: { id }, ConsistentRead: true }));
  return Item as ExchangeRecord | undefined;
}

export async function getMembership(userId: string, membershipId: string): Promise<MembershipRecord | undefined> {
  return readMembership(membershipKey(userId, membershipId));
}

export async function readMembership(id: string): Promise<MembershipRecord | undefined> {
  const { Item } = await db.send(new GetCommand({
    TableName: tableName(), Key: { id }, ConsistentRead: true,
  }));
  return Item as MembershipRecord | undefined;
}

export function membershipState(membership: MembershipRecord): NonNullable<MembershipRecord['state']> {
  return membership.state ?? 'joined';
}

export function membershipVersion(membership: MembershipRecord): string {
  return membership.version ?? membership.createdAt;
}

export function drawRevisionCondition(record: ExchangeRecord) {
  return record.drawRevision
    ? { expression: 'drawRevision = :drawRevision', values: { ':drawRevision': record.drawRevision } }
    : { expression: 'attribute_not_exists(drawRevision)', values: {} };
}

export async function readEventMemberships(record: ExchangeRecord): Promise<MembershipRecord[]> {
  const memberships = new Map<string, MembershipRecord>();
  const pages = paginateQuery({ client: db }, {
    TableName: tableName(), IndexName: membersByEventIndex,
    KeyConditionExpression: 'eventKey = :eventKey', ExpressionAttributeValues: { ':eventKey': record.id },
  });
  for await (const page of pages) {
    const current = await Promise.all((page.Items ?? []).map(({ id }) => readMembership(id)));
    for (const member of current) if (member?.eventKey === record.id) memberships.set(member.id, member);
  }
  return [...memberships.values()];
}

export function membershipCondition(membership: MembershipRecord) {
  return {
    ConditionExpression: membership.version ? '#version = :expected' : 'attribute_not_exists(#version) AND createdAt = :expected',
    ExpressionAttributeNames: { '#version': 'version' },
    ExpressionAttributeValues: { ':expected': membershipVersion(membership) },
  };
}

export async function writeTransaction(items: Transaction): Promise<boolean> {
  try {
    await db.send(new TransactWriteCommand({ TransactItems: items }));
    return true;
  } catch (error) {
    if (!(error instanceof TransactionCanceledException) || error.CancellationReasons?.some(({ Code }) => (
      Code && !['None', 'ConditionalCheckFailed', 'TransactionConflict'].includes(Code)
    ))) throw error;
    await new Promise((resolve) => setTimeout(resolve, 20 + Math.random() * 40));
    return false;
  }
}

export function exchangeForUser(record: ExchangeRecord, userId: string): SavedExchange {
  const { id, name, budget, drawDate, participants, status } = record.exchange;
  const isOrganizer = record.eventOwnerId === userId;
  return { id: isOrganizer ? id : memberEventId(record), name, budget, drawDate, participants, status, registrationState: registrationStateOf(record), exclusions: record.mutualExclusions?.length ?? 0, isOrganizer };
}

export function exchangeForDraw(record: ExchangeRecord, userId: string, draw: DrawRecord): SavedExchange | undefined {
  const outgoing = draw.assignments.find(({ santaId }) => santaId === userId);
  const incoming = draw.assignments.find(({ recipientId }) => recipientId === userId);
  if (!outgoing || !incoming) return;
  const giftNotices: GiftNotice[] = [...(outgoing.giftWarnings ?? [])];
  const sent = giftTrackingOf(outgoing);
  const received = giftTrackingOf(incoming);
  if (sent.status === 'RECEIVED' && sent.updatedAt && sent.noticeRevision !== undefined) {
    giftNotices.push({ kind: 'status', direction: 'outgoing', status: sent.status, revision: sent.noticeRevision, occurredAt: sent.updatedAt });
  }
  if ((received.status === 'PURCHASED' || received.status === 'SHIPPED') && received.updatedAt && received.noticeRevision !== undefined) {
    giftNotices.push({ kind: 'status', direction: 'incoming', status: received.status, revision: received.noticeRevision, occurredAt: received.updatedAt });
  }
  return { ...exchangeForUser(record, userId), assignmentVersion: assignmentVersion(draw), giftRevision: trackingRevision(draw),
    ...(outgoing.recipientChange && { recipientChange: outgoing.recipientChange }), ...(giftNotices.length && { giftNotices }) };
}

async function exchangeWithAssignmentInfo(record: ExchangeRecord, userId: string): Promise<SavedExchange | undefined> {
  let exchange: SavedExchange | undefined = exchangeForUser(record, userId);
  if (record.exchange.status === 'active' || record.exchange.status === 'completed') {
    const draw = await readDrawRecord(record);
    if (draw) exchange = exchangeForDraw(record, userId, draw);
  }
  if (!exchange) return;
  const { Item } = await db.send(new GetCommand({ TableName: tableName(), Key: { id: `CHAMP#${memberEventId(record)}` }, ConsistentRead: true,
    ProjectionExpression: '#status, revision, games', ExpressionAttributeNames: { '#status': 'status' } }));
  if (Item && typeof Item.revision === 'number' && Item.status !== 'DRAFT') {
    const upcoming = (Item.games as { scheduledAt?: string; completed: boolean }[] ?? []).filter(slot => !slot.completed && slot.scheduledAt).map(slot => slot.scheduledAt!).sort()[0];
    exchange.championshipNotice = { status: Item.status, revision: Item.revision, ...(upcoming && { nextGame: upcoming }) };
  }
  return exchange;
}

export function registrationStateOf(record: ExchangeRecord): RegistrationState {
  return record.exchange.status === 'scheduled' ? record.exchange.registrationState ?? 'open' : 'closed';
}

export async function getAccessibleExchange(userId: string, id: string) {
  if (id.length !== 43) {
    const record = await getExchangeRecord(eventKey(userId, id));
    return record && { record, membership: undefined };
  }
  const membership = await getMembership(userId, id);
  if (!membership || membershipState(membership) !== 'joined') return;
  const record = await getExchangeRecord(membership.eventKey);
  return record && { record, membership };
}

export async function getExchange(userId: string, id: string): Promise<SavedExchange | undefined> {
  const access = await getAccessibleExchange(userId, id);
  const record = access?.record;
  return record && exchangeWithAssignmentInfo(record, userId);
}

export async function listExchanges(userId: string): Promise<SavedExchange[]> {
  const exchanges: SavedExchange[] = [];
  const pages = paginateQuery({ client: db }, {
    TableName: tableName(),
    IndexName: eventsOwnerIndex,
    KeyConditionExpression: 'eventOwnerId = :owner',
    ExpressionAttributeValues: { ':owner': userId },
    ScanIndexForward: false,
  });

  for await (const page of pages) {
    const records = (page.Items ?? []) as (ExchangeRecord | MembershipRecord)[];
    const pageEvents = await Promise.all(records.map(async (record) => {
      if ('eventKey' in record) {
        const membership = await readMembership(record.id);
        if (!membership || membershipState(membership) !== 'joined' || membership.eventOwnerId !== userId) return;
        const event = await getExchangeRecord(membership.eventKey);
        return event && exchangeWithAssignmentInfo(event, userId);
      }
      const event = await getExchangeRecord(record.id);
      return event && exchangeWithAssignmentInfo(event, userId);
    }));
    exchanges.push(...pageEvents.filter((event) => event !== undefined));
  }
  return exchanges;
}

export async function createExchange(ownerId: string, { requestId, name, budget, drawDate }: CreateExchangeRequest): Promise<SavedExchange | null> {
  const id = eventKey(ownerId, requestId);
  const exchange: ExchangeDetails = {
    id: requestId, name, budget, drawDate,
    participants: 1, status: 'scheduled', registrationState: 'open', exclusions: 0,
  };
  const record: ExchangeRecord = { id, eventOwnerId: ownerId, createdAt: new Date().toISOString(), exchange };

  try {
    await db.send(new PutCommand({
      TableName: tableName(),
      Item: record,
      ConditionExpression: 'attribute_not_exists(id)',
    }));
    return exchangeForUser(record, ownerId);
  } catch (error) {
    if (!(error instanceof ConditionalCheckFailedException)) throw error;
  }

  // A response may be lost after DynamoDB saves the event. Reuse that event when the form retries.
  const previous = await getExchangeRecord(id);
  if (previous?.exchange.name !== name || previous.exchange.budget !== budget || previous.exchange.drawDate !== drawDate) return null;
  return exchangeForUser(previous, ownerId);
}

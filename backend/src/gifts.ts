import { GetCommand } from '@aws-sdk/lib-dynamodb';
import { type GiftHistoryEntry, type GiftProgress, type GiftState, type GiftStatusUpdate } from './exchanges-contract.ts';
import { assignmentVersion, assignmentVersionCondition, db, getAccessibleExchange, giftHistoryKey, giftTrackingOf, maxTransactionAttempts, readDrawRecord, tableName, trackingRevision, trackingRevisionCondition, writeTransaction, type DrawAssignment, type DrawRecord, type ExchangeRecord, type GiftHistoryRecord } from './exchanges.ts';

type Failure = { statusCode: 403 | 404 | 409; message: string };
const missing: Failure = { statusCode: 404, message: 'Event or gift assignment not found.' };
const unavailable: Failure = { statusCode: 409, message: 'Gift tracking is available after a successful draw.' };
const stale: Failure = { statusCode: 409, message: 'Your gift or assignment changed. Refresh gift tracking and try again.' };

export function parseGiftStatusUpdate(body: Record<string, unknown> | null): GiftStatusUpdate | undefined {
  const { direction, status, assignmentVersion, revision } = body ?? {};
  if ((direction !== 'outgoing' && direction !== 'incoming') || (status !== 'PURCHASED' && status !== 'SHIPPED' && status !== 'RECEIVED')
    || typeof assignmentVersion !== 'number' || !Number.isSafeInteger(assignmentVersion) || assignmentVersion < 1
    || typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0) return;
  return { direction, status, assignmentVersion, revision };
}

function stateForUser(assignment: DrawAssignment): GiftState {
  const { status, revision, updatedAt } = giftTrackingOf(assignment);
  return { status, revision, ...(updatedAt && { updatedAt }) };
}

async function privateHistory(record: ExchangeRecord, draw: DrawRecord, userId: string): Promise<GiftHistoryEntry[]> {
  const versions = draw.giftHistoryVersions ?? [];
  const history = await Promise.all(versions.map(async (version) => {
    const { Item } = await db.send(new GetCommand({ TableName: tableName(), Key: { id: giftHistoryKey(record, version) }, ConsistentRead: true }));
    const archive = Item as GiftHistoryRecord | undefined;
    if (!archive || archive.eventKey !== record.id || archive.assignmentVersion !== version) throw new Error('Gift history is unavailable.');
    return archive.gifts.flatMap(({ santaId, recipientId, tracking }): GiftHistoryEntry[] => {
      if (santaId !== userId && recipientId !== userId) return [];
      return [{ direction: santaId === userId ? 'outgoing' : 'incoming', status: tracking.status,
        ...(tracking.updatedAt && { updatedAt: tracking.updatedAt }), assignmentVersion: version, archivedAt: archive.archivedAt }];
    });
  }));
  return history.flat().sort((first, second) => second.assignmentVersion - first.assignmentVersion);
}

export async function getGiftProgress(userId: string, eventId: string): Promise<GiftProgress | Failure> {
  for (let attempt = 0; attempt < maxTransactionAttempts; attempt++) {
    const access = await getAccessibleExchange(userId, eventId);
    if (!access) return missing;
    const { record } = access;
    if (record.exchange.status !== 'active' && record.exchange.status !== 'completed') return unavailable;
    const draw = await readDrawRecord(record);
    if (!draw) return unavailable;
    const outgoing = draw.assignments.find(({ santaId }) => santaId === userId);
    const incoming = draw.assignments.find(({ recipientId }) => recipientId === userId);
    if (!outgoing || !incoming) return missing;
    const history = await privateHistory(record, draw, userId);
    const latest = await readDrawRecord(record);
    if (!latest || assignmentVersion(latest) !== assignmentVersion(draw) || trackingRevision(latest) !== trackingRevision(draw)) continue;
    const aggregate = { PENDING: 0, PURCHASED: 0, SHIPPED: 0, RECEIVED: 0, total: draw.assignments.length };
    if (record.eventOwnerId === userId) {
      for (const assignment of draw.assignments) aggregate[giftTrackingOf(assignment).status]++;
    }
    return { assignmentVersion: assignmentVersion(draw), trackingRevision: trackingRevision(draw), canEdit: record.exchange.status === 'active',
      outgoing: stateForUser(outgoing), incoming: stateForUser(incoming), history, warnings: outgoing.giftWarnings ?? [],
      ...(record.eventOwnerId === userId && { aggregate }) };
  }
  return stale;
}

export async function changeGiftStatus(userId: string, eventId: string, input: GiftStatusUpdate): Promise<GiftProgress | Failure> {
  if ((input.direction === 'outgoing' && input.status === 'RECEIVED') || (input.direction === 'incoming' && input.status !== 'RECEIVED')) {
    return { statusCode: 403, message: 'Only the giver can mark purchase or shipping, and only the recipient can confirm receipt.' };
  }
  const previousStatus = { PURCHASED: 'PENDING', SHIPPED: 'PURCHASED', RECEIVED: 'SHIPPED' } as const;
  const TableName = tableName();
  for (let attempt = 0; attempt < maxTransactionAttempts; attempt++) {
    const access = await getAccessibleExchange(userId, eventId);
    if (!access) return missing;
    const { record } = access;
    if (record.exchange.status !== 'active') return { statusCode: 409, message: 'Gift tracking can only be updated while the event is active.' };
    const draw = await readDrawRecord(record);
    if (!draw) return unavailable;
    if (assignmentVersion(draw) !== input.assignmentVersion) return stale;
    const assignment = draw.assignments.find((item) => input.direction === 'outgoing' ? item.santaId === userId : item.recipientId === userId);
    if (!assignment) return missing;
    const current = giftTrackingOf(assignment);
    if (current.status === input.status && current.revision === input.revision + 1) return getGiftProgress(userId, eventId);
    if (current.revision !== input.revision) return stale;
    if (current.status !== previousStatus[input.status]) return { statusCode: 409, message: 'Follow the gift steps in order: pending, purchased, shipped, then received.' };

    const nextRevision = trackingRevision(draw) + 1;
    const tracked = { status: input.status, revision: current.revision + 1, updatedAt: new Date().toISOString(), noticeRevision: nextRevision };
    const assignments = draw.assignments.map((item) => ({ ...item, giftTracking: item.santaId === assignment.santaId ? tracked : giftTrackingOf(item) }));
    const updated: DrawRecord = { ...draw, assignments, trackingRevision: nextRevision };
    if (Buffer.byteLength(JSON.stringify(updated)) > 350_000) return { statusCode: 409, message: 'This event has reached its gift tracking storage limit.' };
    const version = assignmentVersionCondition(draw);
    const revision = trackingRevisionCondition(draw);
    if (await writeTransaction([
      { Put: { TableName, Item: updated, ConditionExpression: `attribute_exists(id) AND eventKey = :event AND ${version.expression} AND ${revision.expression}`,
        ExpressionAttributeNames: version.names, ExpressionAttributeValues: { ...version.values, ...revision.values, ':event': record.id } } },
      { ConditionCheck: { TableName, Key: { id: record.id }, ConditionExpression: 'exchange.#status = :active',
        ExpressionAttributeNames: { '#status': 'status' }, ExpressionAttributeValues: { ':active': 'active' } } },
    ])) return getGiftProgress(userId, eventId);
  }
  return stale;
}

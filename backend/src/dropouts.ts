import { randomUUID } from 'node:crypto';
import type { DropoutAction, DropoutRequest, SavedExchange } from './exchanges-contract.ts';
import { assignmentVersion, assignmentVersionCondition, drawRevisionCondition, eventKey, exchangeForUser, getAccessibleExchange, getExchangeRecord, getMembership, maxTransactionAttempts, memberEventId, membershipCondition, membershipState, membershipVersion, readDrawRecord, tableName, writeTransaction, type DrawRecord, type ExchangeRecord, type MembershipRecord } from './exchanges.ts';
import { repairAssignments } from './matching.ts';

type Failure = { statusCode: 403 | 404 | 409; message: string };
const missing: Failure = { statusCode: 404, message: 'Event or participant not found.' };
const organizerStays: Failure = { statusCode: 403, message: 'The organizer must stay in their event.' };
const unavailable: Failure = { statusCode: 409, message: 'Withdrawals are available only after a successful draw while the event is active.' };
const tooFew: Failure = { statusCode: 409, message: 'At least three participants must remain after a dropout.' };
const impossible: Failure = { statusCode: 409, message: 'This dropout would make a valid assignment impossible with the existing exclusions.' };
const stale: Failure = { statusCode: 409, message: 'The roster, request or assignments changed. Refresh Event Details and try again.' };

export function parseDropoutAction(body: Record<string, unknown> | null): DropoutAction | undefined {
  const { participantId, membershipVersion, assignmentVersion, action, requestId } = body ?? {};
  if (typeof participantId !== 'string' || !/^[a-zA-Z0-9._@+-]{1,128}$/.test(participantId)
    || typeof membershipVersion !== 'string' || !membershipVersion || membershipVersion.length > 64
    || typeof assignmentVersion !== 'number' || !Number.isSafeInteger(assignmentVersion) || assignmentVersion < 1
    || (action !== 'approve' && action !== 'remove')) return;
  if (action === 'approve' && (typeof requestId !== 'string' || !/^[a-f0-9-]{36}$/.test(requestId))) return;
  return { participantId, membershipVersion, assignmentVersion, action, ...(action === 'approve' && { requestId: requestId as string }) };
}

function joinedCondition(record: ExchangeRecord, member: MembershipRecord) {
  const condition = membershipCondition(member);
  return {
    ConditionExpression: `(${condition.ConditionExpression}) AND eventKey = :event AND (attribute_not_exists(#state) OR #state = :joined)`,
    ExpressionAttributeNames: { ...condition.ExpressionAttributeNames, '#state': 'state' },
    ExpressionAttributeValues: { ...condition.ExpressionAttributeValues, ':event': record.id, ':joined': 'joined' },
  };
}

function prepareRepair(record: ExchangeRecord, draw: DrawRecord, participantId: string) {
  if (record.exchange.participants !== draw.assignments.length) return stale;
  if (record.exchange.participants <= 3) return tooFew;
  if (!draw.assignments.some(({ santaId }) => santaId === participantId)) return missing;
  return repairAssignments(draw.assignments, participantId, record.mutualExclusions ?? []) ?? impossible;
}

export async function requestDropout(userId: string, eventId: string): Promise<DropoutRequest | Failure> {
  const TableName = tableName();
  for (let attempt = 0; attempt < maxTransactionAttempts; attempt++) {
    const access = await getAccessibleExchange(userId, eventId);
    if (!access) return missing;
    const { record, membership } = access;
    if (!membership) return organizerStays;
    if (record.exchange.status !== 'active') return unavailable;
    const draw = await readDrawRecord(record);
    if (!draw) return unavailable;
    if (!draw.assignments.some(({ santaId }) => santaId === userId)) return missing;
    if (membership.dropoutRequest) return membership.dropoutRequest;
    const repair = prepareRepair(record, draw, userId);
    if ('statusCode' in repair) return repair;

    const request: DropoutRequest = { id: randomUUID(), requestedAt: new Date().toISOString() };
    const condition = joinedCondition(record, membership);
    const version = assignmentVersionCondition(draw);
    if (await writeTransaction([
      { Update: {
        TableName, Key: { id: membership.id }, UpdateExpression: 'SET dropoutRequest = :request',
        ConditionExpression: `${condition.ConditionExpression} AND attribute_not_exists(dropoutRequest)`,
        ExpressionAttributeNames: condition.ExpressionAttributeNames,
        ExpressionAttributeValues: { ...condition.ExpressionAttributeValues, ':request': request },
      } },
      { ConditionCheck: {
        TableName, Key: { id: record.id }, ConditionExpression: 'exchange.#status = :active AND exchange.participants > :minimum',
        ExpressionAttributeNames: { '#status': 'status' }, ExpressionAttributeValues: { ':active': 'active', ':minimum': 3 },
      } },
      { ConditionCheck: {
        TableName, Key: { id: draw.id }, ConditionExpression: `attribute_exists(id) AND eventKey = :event AND ${version.expression}`,
        ExpressionAttributeNames: version.names, ExpressionAttributeValues: { ...version.values, ':event': record.id },
      } },
    ])) return request;
  }
  return stale;
}

export async function applyDropout(ownerId: string, eventId: string, input: DropoutAction): Promise<SavedExchange | Failure> {
  const record = await getExchangeRecord(eventKey(ownerId, eventId));
  if (!record) return missing;
  if (record.eventOwnerId === input.participantId) return organizerStays;
  if (record.exchange.status !== 'active') return unavailable;
  const member = await getMembership(input.participantId, memberEventId(record));
  if (!member || member.eventKey !== record.id || membershipState(member) !== 'joined') return missing;
  if (membershipVersion(member) !== input.membershipVersion) return stale;
  if (input.action === 'approve' && member.dropoutRequest?.id !== input.requestId) return stale;
  const draw = await readDrawRecord(record);
  if (!draw) return unavailable;
  if (assignmentVersion(draw) !== input.assignmentVersion) return stale;

  const repair = prepareRepair(record, draw, input.participantId);
  if ('statusCode' in repair) return repair;
  const nextVersion = assignmentVersion(draw) + 1;
  const changedAt = new Date().toISOString();
  const previous = new Map(draw.assignments.map((item) => [item.santaId, item]));
  const assignments = repair.assignments.map((item) => {
    const prior = previous.get(item.santaId)!;
    return item.recipientId === prior.recipientId ? prior : { ...item, recipientChange: { version: nextVersion, changedAt } };
  });
  const updated: DrawRecord = { ...draw, assignments, version: nextVersion };
  if (Buffer.byteLength(JSON.stringify(updated)) > 350_000) return { statusCode: 409, message: 'The revised draw exceeds the event storage limit.' };
  const departed: MembershipRecord = {
    id: member.id, eventKey: member.eventKey, createdAt: member.createdAt,
    state: input.action === 'approve' ? 'left' : 'removed', version: randomUUID(), departedAt: changedAt,
  };
  const rules = (record.mutualExclusions ?? []).filter(({ firstId, secondId }) => firstId !== input.participantId && secondId !== input.participantId);
  const TableName = tableName();
  const membership = joinedCondition(record, member);
  const version = assignmentVersionCondition(draw);
  const revision = drawRevisionCondition(record);
  if (!await writeTransaction([
    { Put: {
      TableName, Item: departed,
      ConditionExpression: `${membership.ConditionExpression}${input.action === 'approve' ? ' AND dropoutRequest.id = :request' : ''}`,
      ExpressionAttributeNames: membership.ExpressionAttributeNames,
      ExpressionAttributeValues: { ...membership.ExpressionAttributeValues, ...(input.action === 'approve' && { ':request': input.requestId }) },
    } },
    { Put: {
      TableName, Item: updated, ConditionExpression: `attribute_exists(id) AND eventKey = :event AND ${version.expression}`,
      ExpressionAttributeNames: version.names, ExpressionAttributeValues: { ...version.values, ':event': record.id },
    } },
    { Update: {
      TableName, Key: { id: record.id },
      UpdateExpression: 'SET exchange.participants = :remaining, exchange.exclusions = :ruleCount, mutualExclusions = :rules, drawRevision = :nextRevision',
      ConditionExpression: `exchange.#status = :active AND exchange.participants = :count AND ${revision.expression}`,
      ExpressionAttributeNames: { '#status': 'status' },
      ExpressionAttributeValues: { ...revision.values, ':active': 'active', ':count': record.exchange.participants, ':remaining': assignments.length, ':ruleCount': rules.length, ':rules': rules, ':nextRevision': randomUUID() },
    } },
  ])) return stale;

  const own = assignments.find(({ santaId }) => santaId === ownerId);
  return {
    ...exchangeForUser({ ...record, mutualExclusions: rules, exchange: { ...record.exchange, participants: assignments.length, exclusions: rules.length } }, ownerId),
    assignmentVersion: nextVersion, ...(own?.recipientChange && { recipientChange: own.recipientChange }),
  };
}

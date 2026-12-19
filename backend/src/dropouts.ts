import { randomUUID } from 'node:crypto';
import type { DropoutAction, DropoutGiftConfirmation, DropoutRequest, GiftDirection, GiftNotice, SavedExchange } from './exchanges-contract.ts';
import { assignmentVersion, assignmentVersionCondition, drawRevisionCondition, eventKey, exchangeForDraw, getAccessibleExchange, getExchangeRecord, getMembership, giftHistoryKey, giftTrackingOf, maxTransactionAttempts, memberEventId, membershipCondition, membershipState, membershipVersion, readDrawRecord, tableName, trackingRevision, trackingRevisionCondition, writeTransaction, type DrawAssignment, type DrawRecord, type ExchangeRecord, type GiftHistoryRecord, type MembershipRecord } from './exchanges.ts';
import { repairAssignments } from './matching.ts';
import { championshipDeparture, notifyChampionshipMembership } from './championship-store.ts';

type Failure = { statusCode: 403 | 404 | 409; message: string; confirmation?: DropoutGiftConfirmation };
const missing: Failure = { statusCode: 404, message: 'Event or participant not found.' };
const organizerStays: Failure = { statusCode: 403, message: 'The organizer must stay in their event.' };
const unavailable: Failure = { statusCode: 409, message: 'Withdrawals are available only after a successful draw while the event is active.' };
const tooFew: Failure = { statusCode: 409, message: 'At least three participants must remain after a dropout.' };
const impossible: Failure = { statusCode: 409, message: 'This dropout would make a valid assignment impossible with the existing exclusions.' };
const stale: Failure = { statusCode: 409, message: 'The roster, request or assignments changed. Refresh Event Details and try again.' };

export function parseDropoutAction(body: Record<string, unknown> | null): DropoutAction | undefined {
  const { participantId, membershipVersion, assignmentVersion, action, requestId, confirmGiftImpact } = body ?? {};
  if (typeof participantId !== 'string' || !/^[a-zA-Z0-9._@+-]{1,128}$/.test(participantId)
    || typeof membershipVersion !== 'string' || !membershipVersion || membershipVersion.length > 64
    || typeof assignmentVersion !== 'number' || !Number.isSafeInteger(assignmentVersion) || assignmentVersion < 1
    || (action !== 'approve' && action !== 'remove')) return;
  if (action === 'approve' && (typeof requestId !== 'string' || !/^[a-f0-9-]{36}$/.test(requestId))) return;
  let confirmation: DropoutAction['confirmGiftImpact'];
  if (confirmGiftImpact !== undefined) {
    if (!confirmGiftImpact || typeof confirmGiftImpact !== 'object' || !('trackingRevision' in confirmGiftImpact)
      || typeof confirmGiftImpact.trackingRevision !== 'number' || !Number.isSafeInteger(confirmGiftImpact.trackingRevision) || confirmGiftImpact.trackingRevision < 0) return;
    confirmation = { trackingRevision: confirmGiftImpact.trackingRevision };
  }
  return { participantId, membershipVersion, assignmentVersion, action, ...(action === 'approve' && { requestId: requestId as string }), ...(confirmation && { confirmGiftImpact: confirmation }) };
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
  const nextTrackingRevision = trackingRevision(draw) + 1;
  const changedAt = new Date().toISOString();
  const previous = new Map(draw.assignments.map((item) => [item.santaId, item]));
  const repairedRecipients = new Map(repair.assignments.map(({ santaId, recipientId }) => [santaId, recipientId]));
  const archived = draw.assignments.filter(({ santaId, recipientId }) => repairedRecipients.get(santaId) !== recipientId)
    .map((item) => ({ santaId: item.santaId, recipientId: item.recipientId, tracking: giftTrackingOf(item) }));
  const affectedGifts = archived.filter(({ tracking }) => tracking.status !== 'PENDING').length;
  if (affectedGifts && input.confirmGiftImpact?.trackingRevision !== trackingRevision(draw)) {
    return { statusCode: 409, message: 'This repair affects gifts that have already been purchased, shipped or received. Confirm the gift impact to proceed.', confirmation: { trackingRevision: trackingRevision(draw), affectedGifts } };
  }

  const warnings = new Map<string, GiftNotice[]>(repair.assignments.map(({ santaId }) => [santaId, [...(previous.get(santaId)?.giftWarnings ?? [])]]));
  for (const { santaId, recipientId, tracking } of archived) {
    if (tracking.status === 'PENDING') continue;
    const addWarning = (id: string, direction: GiftDirection) => {
      const current = warnings.get(id);
      if (current) warnings.set(id, [...current.filter((notice) => notice.direction !== direction),
        { kind: 'warning', direction, status: tracking.status, revision: nextTrackingRevision, occurredAt: changedAt }]);
    };
    addWarning(santaId, 'outgoing');
    addWarning(recipientId, 'incoming');
  }
  const assignments = repair.assignments.map((item): DrawAssignment => {
    const prior = previous.get(item.santaId)!;
    const next: DrawAssignment = item.recipientId === prior.recipientId ? { ...prior, giftTracking: giftTrackingOf(prior) }
      : { ...item, recipientChange: { version: nextVersion, changedAt }, giftTracking: { status: 'PENDING', revision: 0 } };
    const notices = warnings.get(item.santaId) ?? [];
    return { ...next, ...(notices.length && { giftWarnings: notices }) };
  });
  const history: GiftHistoryRecord = { id: giftHistoryKey(record, assignmentVersion(draw)), eventKey: record.id, assignmentVersion: assignmentVersion(draw), archivedAt: changedAt, gifts: archived };
  const updated: DrawRecord = { ...draw, assignments, version: nextVersion, trackingRevision: nextTrackingRevision, giftHistoryVersions: [...(draw.giftHistoryVersions ?? []), history.assignmentVersion] };
  if (Buffer.byteLength(JSON.stringify(updated)) > 350_000 || Buffer.byteLength(JSON.stringify(history)) > 350_000) return { statusCode: 409, message: 'The revised draw exceeds the event storage limit.' };
  const departed: MembershipRecord = {
    id: member.id, eventKey: member.eventKey, createdAt: member.createdAt,
    state: input.action === 'approve' ? 'left' : 'removed', version: randomUUID(), departedAt: changedAt,
  };
  const rules = (record.mutualExclusions ?? []).filter(({ firstId, secondId }) => firstId !== input.participantId && secondId !== input.participantId);
  const TableName = tableName();
  const membership = joinedCondition(record, member);
  const version = assignmentVersionCondition(draw);
  const tracking = trackingRevisionCondition(draw);
  const revision = drawRevisionCondition(record);
  if (!await writeTransaction([
    { Put: {
      TableName, Item: departed,
      ConditionExpression: `${membership.ConditionExpression}${input.action === 'approve' ? ' AND dropoutRequest.id = :request' : ''}`,
      ExpressionAttributeNames: membership.ExpressionAttributeNames,
      ExpressionAttributeValues: { ...membership.ExpressionAttributeValues, ...(input.action === 'approve' && { ':request': input.requestId }) },
    } },
    { Put: {
      TableName, Item: updated, ConditionExpression: `attribute_exists(id) AND eventKey = :event AND ${version.expression} AND ${tracking.expression}`,
      ExpressionAttributeNames: version.names, ExpressionAttributeValues: { ...version.values, ...tracking.values, ':event': record.id },
    } },
    { Put: { TableName, Item: history, ConditionExpression: 'attribute_not_exists(id)' } },
    { Update: {
      TableName, Key: { id: record.id },
      UpdateExpression: 'SET exchange.participants = :remaining, exchange.exclusions = :ruleCount, mutualExclusions = :rules, drawRevision = :nextRevision',
      ConditionExpression: `exchange.#status = :active AND exchange.participants = :count AND ${revision.expression}`,
      ExpressionAttributeNames: { '#status': 'status' },
      ExpressionAttributeValues: { ...revision.values, ':active': 'active', ':count': record.exchange.participants, ':remaining': assignments.length, ':ruleCount': rules.length, ':rules': rules, ':nextRevision': randomUUID() },
    } },
    ...await championshipDeparture(record, input.participantId),
  ])) return stale;

  await notifyChampionshipMembership(record);

  return exchangeForDraw({ ...record, mutualExclusions: rules, exchange: { ...record.exchange, participants: assignments.length, exclusions: rules.length } }, ownerId, updated) ?? stale;
}

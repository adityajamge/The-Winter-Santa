import { randomUUID } from 'node:crypto';
import { GetCommand, TransactGetCommand } from '@aws-sdk/lib-dynamodb';
import { hasWishlistContent, wishlistLimits, wishlistPreferenceLevels, type WishlistDraft, type WishlistItem, type WishlistView } from './exchanges-contract.ts';
import { db, eventKey, getMembership, maxTransactionAttempts, memberEventId, membershipCondition, membershipState, membershipVersion, tableName, writeTransaction, type ExchangeRecord, type MembershipRecord, type Transaction } from './exchanges.ts';

type WishlistRecord = { id: string; draft: WishlistDraft; revision: string; readyFor?: string };
type Failure = { statusCode: 404 | 409; message: string };
type WishlistChange = { draft: WishlistDraft } | { ready: boolean };
type WishlistSnapshot = { record: ExchangeRecord; membership?: MembershipRecord; saved?: WishlistRecord };

const emptyDraft: WishlistDraft = { items: [], preferences: '', interests: '', avoid: '' };
const unavailable: Failure = { statusCode: 404, message: 'Event not found.' };
const conflict: Failure = { statusCode: 409, message: 'Your wishlist or membership changed. Reload your wishlist and try again.' };
const uuidPattern = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/;

function boundedText(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string' || value.length > max) return;
  return value.trim();
}

export function parseWishlistDraft(value: Record<string, unknown>): WishlistDraft | undefined {
  const preferences = boundedText(value.preferences, wishlistLimits.note);
  const interests = boundedText(value.interests, wishlistLimits.note);
  const avoid = boundedText(value.avoid, wishlistLimits.note);
  if (preferences === undefined || interests === undefined || avoid === undefined) return;
  if (!Array.isArray(value.items) || value.items.length > wishlistLimits.items) return;

  const items: WishlistItem[] = [];
  const ids = new Set<string>();
  for (const entry of value.items as unknown[]) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return;
    const item = entry as Record<string, unknown>;
    const { id, estimatedPrice } = item;
    const preference = wishlistPreferenceLevels.find((level) => level === item.preference);
    const name = boundedText(item.name, wishlistLimits.name);
    const description = boundedText(item.description, wishlistLimits.description);
    if (typeof id !== 'string' || !uuidPattern.test(id) || ids.has(id) || !name || description === undefined) return;
    if (typeof estimatedPrice !== 'number' || !Number.isFinite(estimatedPrice) || estimatedPrice < 0 || estimatedPrice > wishlistLimits.price
      || Math.abs(estimatedPrice * 100 - Math.round(estimatedPrice * 100)) > 0.000001) return;
    if (!preference) return;

    let productUrl = boundedText(item.productUrl ?? '', wishlistLimits.url);
    if (productUrl === undefined) return;
    if (productUrl) {
      const url = URL.parse(productUrl);
      if (!url || !/^https?:\/\//i.test(productUrl) || url.username || url.password || url.href.length > wishlistLimits.url) return;
      productUrl = url.href;
    }
    ids.add(id);
    items.push({ id, name, description, estimatedPrice, preference, ...(productUrl && { productUrl }) });
  }
  return { items, preferences, interests, avoid };
}

// Assignment details and membership evidence come only from trusted storage.
export function canReadWishlist({ record, viewerId, ownerId, viewerIsMember, ownerIsMember, assignment }: {
  record: ExchangeRecord;
  viewerId: string;
  ownerId: string;
  viewerIsMember: boolean;
  ownerIsMember: boolean;
  assignment?: { eventKey: string; santaId: string; recipientId: string };
}): boolean {
  if (!viewerIsMember || !ownerIsMember) return false;
  if (viewerId === ownerId) return true;
  return (record.exchange.status === 'active' || record.exchange.status === 'completed') && assignment?.eventKey === record.id
    && assignment.santaId === viewerId && assignment.recipientId === ownerId;
}

function wishlistKey(record: Pick<ExchangeRecord, 'id'>, userId: string) {
  return `WISHLIST#${memberEventId(record)}#${userId}`;
}

function enrollment(membership?: MembershipRecord): string {
  return membership ? membershipVersion(membership) : 'organizer';
}

function allowsChanges(record: ExchangeRecord): boolean {
  return record.exchange.status === 'scheduled' || record.exchange.status === 'active';
}

function view(record: ExchangeRecord, membership?: MembershipRecord, saved?: WishlistRecord): WishlistView {
  return {
    ...(saved?.draft ?? emptyDraft), budget: record.exchange.budget, canEdit: allowsChanges(record),
    ready: saved?.readyFor === enrollment(membership), revision: saved?.revision ?? null,
  };
}

export async function readWishlistReadiness(record: ExchangeRecord, userId: string, membership?: MembershipRecord): Promise<boolean> {
  const { Item } = await db.send(new GetCommand({
    TableName: tableName(), Key: { id: wishlistKey(record, userId) }, ProjectionExpression: 'readyFor', ConsistentRead: true,
  }));
  return Item?.readyFor === enrollment(membership);
}

async function ownWishlist(userId: string, eventId: string): Promise<WishlistSnapshot | undefined> {
  const joinedEvent = eventId.length === 43;
  const prior = joinedEvent ? await getMembership(userId, eventId) : undefined;
  if (joinedEvent && (!prior || membershipState(prior) !== 'joined')) return;
  const id = prior?.eventKey ?? eventKey(userId, eventId);
  const keys = [id, wishlistKey({ id }, userId), ...(prior ? [prior.id] : [])];
  const { Responses } = await db.send(new TransactGetCommand({
    TransactItems: keys.map((key) => ({ Get: { TableName: tableName(), Key: { id: key } } })),
  }));
  const [eventResult, wishlistResult, membershipResult] = Responses ?? [];
  const record = eventResult?.Item as ExchangeRecord | undefined;
  if (!record) return;
  const membership = membershipResult?.Item as MembershipRecord | undefined;
  const isMember = joinedEvent
    ? Boolean(membership && membership.eventKey === id && membershipState(membership) === 'joined')
    : record.eventOwnerId === userId;
  if (!canReadWishlist({ record, viewerId: userId, ownerId: userId, viewerIsMember: isMember, ownerIsMember: isMember })) return;
  return { record, membership, saved: wishlistResult?.Item as WishlistRecord | undefined };
}

export async function getWishlist(userId: string, eventId: string): Promise<WishlistView | Failure> {
  const current = await ownWishlist(userId, eventId);
  return current ? view(current.record, current.membership, current.saved) : unavailable;
}

export async function readAssignedWishlist(record: ExchangeRecord, viewerId: string, assignment: { eventKey: string; santaId: string; recipientId: string }): Promise<WishlistDraft | undefined> {
  const ownerId = assignment.recipientId;
  const eventId = (id: string) => id === record.eventOwnerId ? record.exchange.id : memberEventId(record);
  const recipient = await ownWishlist(ownerId, eventId(ownerId));
  const viewer = viewerId === record.eventOwnerId ? true : await getMembership(viewerId, eventId(viewerId));
  const viewerIsMember = viewer === true || Boolean(viewer && viewer.eventKey === record.id && membershipState(viewer) === 'joined');
  if (!recipient || recipient.record.id !== record.id || !canReadWishlist({ record: recipient.record, viewerId, ownerId, viewerIsMember, ownerIsMember: true, assignment })) return;
  return recipient.saved?.draft ?? emptyDraft;
}

export async function changeWishlist(userId: string, eventId: string, revision: string | null, change: WishlistChange): Promise<WishlistView | Failure> {
  const TableName = tableName();
  let originalEnrollment: string | undefined;
  for (let attempt = 0; attempt < maxTransactionAttempts; attempt += 1) {
    const current = await ownWishlist(userId, eventId);
    if (!current) return unavailable;
    const { record, membership, saved } = current;
    if (!allowsChanges(record)) return { statusCode: 409, message: 'Wishlists and readiness are read-only for this event.' };
    const currentEnrollment = enrollment(membership);
    originalEnrollment ??= currentEnrollment;
    if (originalEnrollment !== currentEnrollment || revision !== (saved?.revision ?? null)) return conflict;

    const draft = 'draft' in change ? change.draft : saved?.draft ?? emptyDraft;
    const hasContent = hasWishlistContent(draft);
    if ('ready' in change && change.ready && !hasContent) {
      return { statusCode: 409, message: 'Add a wishlist item or save a gift preference before marking yourself ready.' };
    }
    const ready = hasContent && ('ready' in change ? change.ready : saved?.readyFor === currentEnrollment);
    const updated: WishlistRecord = {
      id: wishlistKey(record, userId), draft, revision: randomUUID(), ...(ready && { readyFor: currentEnrollment }),
    };
    const transaction: Transaction = [
      { Put: { TableName, Item: updated, ...(saved ? {
        ConditionExpression: 'revision = :revision', ExpressionAttributeValues: { ':revision': saved.revision },
      } : { ConditionExpression: 'attribute_not_exists(id)' }) } },
      { ConditionCheck: {
        TableName, Key: { id: record.id }, ConditionExpression: 'exchange.#status IN (:scheduled, :active)',
        ExpressionAttributeNames: { '#status': 'status' }, ExpressionAttributeValues: { ':scheduled': 'scheduled', ':active': 'active' },
      } },
    ];
    if (membership) {
      const condition = membershipCondition(membership);
      transaction.push({ ConditionCheck: {
        TableName, Key: { id: membership.id },
        ConditionExpression: `(${condition.ConditionExpression}) AND eventKey = :event AND (attribute_not_exists(#state) OR #state = :joined)`,
        ExpressionAttributeNames: { ...condition.ExpressionAttributeNames, '#state': 'state' },
        ExpressionAttributeValues: { ...condition.ExpressionAttributeValues, ':event': record.id, ':joined': 'joined' },
      } });
    }
    if (await writeTransaction(transaction)) return view(record, membership, updated);
  }
  return conflict;
}

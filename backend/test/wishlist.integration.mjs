import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { CreateTableCommand, DeleteTableCommand, DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { eventInvitationPath, eventLifecyclePath, eventMembershipPath, eventParticipantPath, eventParticipantsPath, eventReadinessPath, eventsOwnerIndex, eventsPath, eventWishlistPath, invitationJoinPath, invitationPreviewPath, membersByEventIndex, participantApprovalPath } from '../src/exchanges-contract.ts';

const endpoint = new URL(process.argv[2] ?? 'http://127.0.0.1:8189');
assert.equal(endpoint.href, `http://127.0.0.1:${endpoint.port}/`, 'Use a DynamoDB Local loopback URL with a port.');
const nonce = randomUUID().replaceAll('-', '');
const TableName = `WishlistTest${nonce}`;
const credentials = { accessKeyId: nonce, secretAccessKey: nonce };
Object.assign(process.env, {
  AWS_REGION: 'us-east-1', AWS_ACCESS_KEY_ID: credentials.accessKeyId, AWS_SECRET_ACCESS_KEY: credentials.secretAccessKey,
  AWS_ENDPOINT_URL_DYNAMODB: endpoint.href, AWS_IGNORE_CONFIGURED_ENDPOINT_URLS: 'false', EVENTS_TABLE_NAME: TableName,
});
delete process.env.AWS_SESSION_TOKEN;
delete process.env.USER_POOL_ID;

const { handler } = await import('../src/lambda.ts');
const { db, eventKey, getExchangeRecord } = await import('../src/exchanges.ts');
const { canReadWishlist } = await import('../src/wishlists.ts');
const client = new DynamoDBClient({ endpoint: endpoint.href, region: 'us-east-1', credentials });
const owner = 'test-organizer';
const guest = 'test-guest';
const stranger = 'test-stranger';
const note = 'Private gift preferences';
const empty = { items: [], preferences: '', interests: '', avoid: '' };
const item = { id: randomUUID(), name: 'Private book idea', description: 'Hardcover edition', estimatedPrice: 2599.99, productUrl: 'https://example.test/book', preference: 'high' };

async function api(method, path, user, eventId, data, participantId) {
  const authorizer = user ? { jwt: { claims: { sub: user, token_use: 'access' } } } : undefined;
  const response = await handler({
    routeKey: `${method} ${path}`, requestContext: { authorizer }, pathParameters: { eventId, participantId },
    queryStringParameters: { userId: guest }, body: data === undefined ? undefined : JSON.stringify(data),
  });
  return { status: response.statusCode, body: JSON.parse(response.body) };
}

const create = async name => (await api('POST', eventsPath, owner, undefined, { requestId: randomUUID(), name, budget: 800, drawDate: '2030-12-24' })).body.event.id;
const read = (user, eventId) => api('GET', eventWishlistPath, user, eventId);
const save = (user, eventId, revision, draft) => api('PUT', eventWishlistPath, user, eventId, { ...draft, revision });
const ready = (user, eventId, revision, value) => api('PUT', eventReadinessPath, user, eventId, { revision, ready: value });
const roster = async (user, eventId) => (await api('GET', eventParticipantsPath, user, eventId)).body.roster;
const join = async token => (await api('POST', invitationJoinPath, guest, undefined, { token })).body.eventId;

const index = (IndexName, key) => ({
  IndexName, Projection: { ProjectionType: 'ALL' },
  KeySchema: [{ AttributeName: key, KeyType: 'HASH' }, { AttributeName: 'createdAt', KeyType: 'RANGE' }],
});
await client.send(new CreateTableCommand({
  TableName, BillingMode: 'PAY_PER_REQUEST', KeySchema: [{ AttributeName: 'id', KeyType: 'HASH' }],
  AttributeDefinitions: ['id', 'eventOwnerId', 'eventKey', 'createdAt'].map(AttributeName => ({ AttributeName, AttributeType: 'S' })),
  GlobalSecondaryIndexes: [index(eventsOwnerIndex, 'eventOwnerId'), index(membersByEventIndex, 'eventKey')],
}));

try {
  const id = await create('Wishlist test exchange');
  const unrelatedId = await create('Second exchange');
  const { token } = (await api('POST', eventInvitationPath, owner, id)).body.invitation;
  const memberId = await join(token);
  assert.equal((await read(undefined, id)).status, 401);
  assert.equal((await save(undefined, id, null, empty)).status, 401);
  assert.equal((await ready(undefined, id, null, true)).status, 401);
  assert.equal((await read(stranger, memberId)).status, 404);
  assert.equal((await read(owner, memberId)).status, 404);
  assert.equal((await read(guest, id)).status, 404);
  assert.equal((await save(stranger, memberId, null, empty)).status, 404);
  assert.equal((await ready(stranger, memberId, null, false)).status, 404);
  assert.equal((await ready(guest, memberId, null, true)).status, 409);
  assert.deepEqual((await read(guest, memberId)).body.wishlist, { ...empty, ready: false, revision: null, canEdit: true, budget: 800 });

  for (const invalid of [{ estimatedPrice: -2 }, { estimatedPrice: 1.001 }, { preference: 'extra' }, { productUrl: 'javascript:alert(1)' }, { productUrl: 'https://sample:password@example.test/item' }]) {
    assert.equal((await save(guest, memberId, null, { ...empty, items: [{ ...item, ...invalid }] })).status, 400);
  }
  assert.equal((await save(guest, memberId, null, { ...empty, items: [item, item] })).status, 400);
  const original = await save(guest, memberId, null, {
    ...empty, items: [item], preferences: note, interests: 'Fiction', avoid: 'Perfume', ownerId: owner, ready: true,
  });
  assert.equal(original.status, 200, JSON.stringify(original));
  assert.equal(original.body.wishlist.ready, false);
  assert.deepEqual((await read(guest, memberId)).body.wishlist.items, [item]);
  assert.deepEqual((await read(owner, id)).body.wishlist.items, []);
  assert.equal((await read(owner, id)).body.wishlist.preferences, '');
  assert.deepEqual((await read(owner, unrelatedId)).body.wishlist.items, []);
  assert.equal((await api('GET', `${eventWishlistPath}/{userId}`, owner, id)).status, 404);

  const ownerDraft = (await save(owner, id, null, { ...empty, avoid: 'Coffee' })).body.wishlist;
  const ownerReady = (await ready(owner, id, ownerDraft.revision, true)).body.wishlist;
  assert.equal(ownerReady.ready, true);
  assert.equal((await read(owner, unrelatedId)).body.wishlist.avoid, '');
  const guestReady = (await ready(guest, memberId, original.body.wishlist.revision, true)).body.wishlist;
  assert.equal(guestReady.ready, true);
  const publicRoster = await roster(owner, id);
  assert.deepEqual([publicRoster.readyCount, publicRoster.pendingCount], [2, 0]);
  assert(publicRoster.participants.every(({ ready }) => ready));
  assert(!JSON.stringify(publicRoster).includes(note));
  const preview = (await api('POST', invitationPreviewPath, undefined, undefined, { token })).body.invitation;
  assert.deepEqual(Object.keys(preview).sort(), ['budget', 'drawDate', 'expiresAt', 'name', 'registrationState']);
  const list = (await api('GET', eventsPath, owner)).body.events;
  assert(!JSON.stringify(list).includes(note));
  assert.equal((await save(guest, memberId, original.body.wishlist.revision, empty)).status, 409);

  const pending = (await ready(guest, memberId, guestReady.revision, false)).body.wishlist;
  assert.equal(pending.ready, false);
  const edited = (await save(guest, memberId, pending.revision, { ...empty, items: [{ ...item, name: 'Updated book' }] })).body.wishlist;
  assert.equal(edited.items[0].name, 'Updated book');
  const reready = (await ready(guest, memberId, edited.revision, true)).body.wishlist;
  const deleted = (await save(guest, memberId, reready.revision, empty)).body.wishlist;
  assert.deepEqual(deleted.items, []);
  assert.equal(deleted.ready, false);
  const withPreferences = (await save(guest, memberId, deleted.revision, { ...empty, preferences: note })).body.wishlist;
  const beforeLeave = (await ready(guest, memberId, withPreferences.revision, true)).body.wishlist;

  const send = db.send;
  const intercepted = Promise.withResolvers();
  const release = Promise.withResolvers();
  db.send = async function (command, ...args) {
    if (command.input.TransactItems?.some(({ Put }) => Put?.Item.id.startsWith('WISHLIST#'))) {
      intercepted.resolve(true);
      await release.promise;
    }
    return send.call(this, command, ...args);
  };
  const inFlight = save(guest, memberId, beforeLeave.revision, { ...empty, preferences: 'Stale write' });
  try {
    assert.equal(await Promise.race([intercepted.promise, inFlight.then(() => false)]), true);
    const self = (await roster(guest, memberId)).participants.find(({ isYou }) => isYou);
    assert.equal((await api('DELETE', eventMembershipPath, guest, memberId, { version: self.version })).status, 200);
    assert.equal((await read(guest, memberId)).status, 404);
  } finally {
    db.send = send;
    release.resolve();
  }
  assert.equal((await inFlight).status, 404);
  assert.equal(await join(token), memberId);
  const rejoined = (await read(guest, memberId)).body.wishlist;
  assert.equal(rejoined.preferences, note);
  assert.equal(rejoined.ready, false);
  assert.equal((await roster(owner, id)).pendingCount, 1);

  const member = (await roster(owner, id)).participants.find(({ id }) => id === guest);
  assert.equal((await api('DELETE', eventParticipantPath, owner, id, { version: member.version }, guest)).status, 200);
  assert.equal((await read(guest, memberId)).status, 404);
  assert.equal((await ready(guest, memberId, rejoined.revision, true)).status, 404);
  const removal = (await roster(owner, id)).removed[0];
  assert.equal((await api('POST', participantApprovalPath, owner, id, { version: removal.version }, guest)).status, 200);
  assert.equal(await join(token), memberId);

  const record = await getExchangeRecord(eventKey(owner, id));
  const assignment = { eventKey: record.id, santaId: owner, recipientId: guest };
  const proof = { record, viewerId: owner, ownerId: guest, viewerIsMember: true, ownerIsMember: true, assignment };
  assert.equal(canReadWishlist(proof), false);
  await db.send(new UpdateCommand({ TableName, Key: { id: record.id }, UpdateExpression: 'SET exchange.#status = :active', ExpressionAttributeNames: { '#status': 'status' }, ExpressionAttributeValues: { ':active': 'active' } }));
  const active = { ...proof, record: await getExchangeRecord(record.id) };
  assert.equal(canReadWishlist(active), true);
  assert.equal(canReadWishlist({ ...active, assignment: undefined }), false);
  assert.equal(canReadWishlist({ ...active, ownerIsMember: false }), false);
  assert.equal(canReadWishlist({ ...active, viewerIsMember: false }), false);
  assert.equal(canReadWishlist({ ...active, assignment: { ...assignment, eventKey: eventKey(owner, unrelatedId) } }), false);
  assert.equal(canReadWishlist({ ...active, assignment: { ...assignment, recipientId: stranger } }), false);
  assert.equal((await read(owner, id)).body.wishlist.preferences, '');

  const activeDraft = (await save(guest, memberId, rejoined.revision, { ...empty, interests: 'Active exchange' })).body.wishlist;
  assert.equal(activeDraft.interests, 'Active exchange');
  assert.equal((await api('POST', eventLifecyclePath, owner, id, { action: 'complete' })).status, 200);
  assert.equal((await read(guest, memberId)).body.wishlist.canEdit, false);
  assert.equal((await save(guest, memberId, activeDraft.revision, empty)).status, 409);
  assert.equal((await ready(guest, memberId, activeDraft.revision, true)).status, 409);
  assert.equal((await api('POST', eventLifecyclePath, owner, unrelatedId, { action: 'cancel' })).status, 200);
  assert.equal((await read(owner, unrelatedId)).body.wishlist.canEdit, false);
  assert.equal((await save(owner, unrelatedId, null, empty)).status, 409);

  console.log('Wishlist and readiness integration passed with DynamoDB Local, including private access, stale writes, departure and lifecycle restrictions.');
} finally {
  await client.send(new DeleteTableCommand({ TableName }));
  client.destroy();
}

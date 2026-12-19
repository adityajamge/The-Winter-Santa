import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { CreateTableCommand, DeleteTableCommand, DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { eventDrawPath, eventDropoutRequestPath, eventDropoutsPath, eventGiftsPath, eventInvitationPath, eventLifecyclePath, eventParticipantsPath, eventsOwnerIndex, eventsPath, invitationJoinPath, membersByEventIndex } from '../src/exchanges-contract.ts';

const endpoint = new URL(process.argv[2] ?? 'http://127.0.0.1:8189');
assert.equal(endpoint.href, `http://127.0.0.1:${endpoint.port}/`, 'Use a DynamoDB Local loopback URL with a port.');
const nonce = randomUUID().replaceAll('-', '');
const TableName = `GiftTest${nonce}`;
Object.assign(process.env, { AWS_REGION: 'us-east-1', AWS_ACCESS_KEY_ID: nonce, AWS_SECRET_ACCESS_KEY: nonce,
  AWS_ENDPOINT_URL_DYNAMODB: endpoint.href, AWS_IGNORE_CONFIGURED_ENDPOINT_URLS: 'false', EVENTS_TABLE_NAME: TableName });
delete process.env.AWS_SESSION_TOKEN;
delete process.env.USER_POOL_ID;
const { handler } = await import('../src/lambda.ts');
const { db, drawKey, eventKey, giftHistoryKey, getMembership, readDrawRecord } = await import('../src/exchanges.ts');
const client = new DynamoDBClient({ endpoint: endpoint.href, region: 'us-east-1', credentials: { accessKeyId: nonce, secretAccessKey: nonce } });
const owner = 'organizer';
const alice = 'alice';
const bob = 'bob';
const carol = 'carol';
const dave = 'dave';
const stranger = 'stranger';

async function api(method, path, user, eventId, data) {
  const result = await handler({ routeKey: `${method} ${path}`, pathParameters: { eventId },
    requestContext: { authorizer: user ? { jwt: { claims: { sub: user, token_use: 'access' } } } : undefined },
    body: data === undefined ? undefined : JSON.stringify(data) });
  return { status: result.statusCode, body: JSON.parse(result.body) };
}
const get = (user, id) => api('GET', eventGiftsPath, user, id);
const update = (user, id, direction, status, revision, assignmentVersion = 1) => api('PUT', eventGiftsPath, user, id, { direction, status, revision, assignmentVersion });
const lifecycle = (id, action) => api('POST', eventLifecyclePath, owner, id, { action });
const stored = id => readDrawRecord({ id: eventKey(owner, id) });
const archive = async (id, version) => (await db.send(new GetCommand({ TableName, Key: { id: giftHistoryKey({ id: eventKey(owner, id) }, version) }, ConsistentRead: true }))).Item;
const removal = async (id, participantId) => {
  const { body: { roster } } = await api('GET', eventParticipantsPath, owner, id);
  return { participantId, membershipVersion: roster.participants.find((member) => member.id === participantId).version, assignmentVersion: roster.assignmentVersion, action: 'remove' };
};
const dropout = (id, input, actor = owner) => api('POST', eventDropoutsPath, actor, id, input);
const privateResponse = (value) => assert(!/"(?:santaId|recipientId|assignments|giftHistoryVersions|eventKey)"/.test(JSON.stringify(value)), 'Response contains an internal assignment field.');

async function prepare(name, ids, legacy = false) {
  const { body: { event: { id } } } = await api('POST', eventsPath, owner, undefined, { requestId: randomUUID(), name, budget: 600, drawDate: '2030-12-24' });
  assert.equal((await get(owner, id)).status, 409);
  const { body: { invitation: { token } } } = await api('POST', eventInvitationPath, owner, id);
  let memberId;
  for (const user of ids.slice(1)) {
    const joined = await api('POST', invitationJoinPath, user, undefined, { token });
    assert.equal(joined.status, 200);
    memberId = joined.body.eventId;
  }
  await lifecycle(id, 'close-registration');
  assert.equal((await api('POST', eventDrawPath, owner, id)).status, 200);
  const generated = await stored(id);
  assert.equal(generated.trackingRevision, 0);
  assert(generated.assignments.every(({ giftTracking }) => giftTracking.status === 'PENDING' && giftTracking.revision === 0));
  // Force a known valid cycle in this isolated fixture so dropout effects are deterministic.
  const assignments = ids.map((santaId, index) => ({ santaId, recipientId: ids[(index + 1) % ids.length], ...(legacy ? {} : { giftTracking: { status: 'PENDING', revision: 0 } }) }));
  await db.send(new UpdateCommand({ TableName, Key: { id: drawKey({ id: eventKey(owner, id) }) },
    UpdateExpression: legacy ? 'SET assignments = :assignments REMOVE trackingRevision' : 'SET assignments = :assignments', ExpressionAttributeValues: { ':assignments': assignments } }));
  return { id, memberId };
}

const index = (IndexName, key) => ({ IndexName, Projection: { ProjectionType: 'ALL' }, KeySchema: [{ AttributeName: key, KeyType: 'HASH' }, { AttributeName: 'createdAt', KeyType: 'RANGE' }] });
await client.send(new CreateTableCommand({ TableName, BillingMode: 'PAY_PER_REQUEST', KeySchema: [{ AttributeName: 'id', KeyType: 'HASH' }],
  AttributeDefinitions: ['id', 'eventOwnerId', 'eventKey', 'createdAt'].map(AttributeName => ({ AttributeName, AttributeType: 'S' })),
  GlobalSecondaryIndexes: [index(eventsOwnerIndex, 'eventOwnerId'), index(membersByEventIndex, 'eventKey')],
}));

try {
  const { id, memberId } = await prepare('Gift tracking and repair', [owner, alice, bob, carol, dave], true);
  assert.equal((await get(undefined, id)).status, 401);
  assert.equal((await get(stranger, memberId)).status, 404);
  assert.equal((await get(alice, id)).status, 404);
  assert.equal((await update(stranger, memberId, 'outgoing', 'PURCHASED', 0)).status, 404);
  assert.equal((await update(owner, id, 'outgoing', 'RECEIVED', 0)).status, 403);
  assert.equal((await update(alice, memberId, 'incoming', 'PURCHASED', 0)).status, 403);
  assert.equal((await update(owner, id, 'outgoing', 'SHIPPED', 0)).status, 409);
  assert.equal((await update(alice, memberId, 'incoming', 'RECEIVED', 0)).status, 409);
  const initial = (await get(owner, id)).body.progress;
  assert.deepEqual(initial.aggregate, { PENDING: 5, PURCHASED: 0, SHIPPED: 0, RECEIVED: 0, total: 5 });
  assert.deepEqual(initial.outgoing, { status: 'PENDING', revision: 0 });
  assert.deepEqual(initial.incoming, { status: 'PENDING', revision: 0 });
  assert.equal((await get(alice, memberId)).body.progress.aggregate, undefined);
  privateResponse(initial);

  // Writes to two different gifts must survive even when they read the same draw revision.
  const purchases = await Promise.all([update(owner, id, 'outgoing', 'PURCHASED', 0), update(bob, memberId, 'outgoing', 'PURCHASED', 0)]);
  assert(purchases.every(({ status }) => status === 200), JSON.stringify(purchases));
  assert.equal((await stored(id)).trackingRevision, 2);
  assert((await stored(id)).assignments.every(({ giftTracking }) => giftTracking));
  assert.equal((await update(owner, id, 'outgoing', 'PURCHASED', 0)).status, 200);
  assert.equal((await stored(id)).trackingRevision, 2);
  assert.equal((await update(bob, memberId, 'outgoing', 'SHIPPED', 0)).status, 409);
  assert.equal((await update(bob, memberId, 'outgoing', 'SHIPPED', 1)).status, 200);
  assert.equal((await update(alice, memberId, 'outgoing', 'PURCHASED', 0)).status, 200);
  assert.equal((await update(alice, memberId, 'outgoing', 'SHIPPED', 1)).status, 200);
  assert.equal((await update(dave, memberId, 'outgoing', 'PURCHASED', 0)).status, 200);
  assert.equal((await update(dave, memberId, 'outgoing', 'SHIPPED', 1)).status, 200);
  assert.equal((await update(owner, id, 'incoming', 'RECEIVED', 2)).status, 200);
  assert.equal((await get(owner, id)).body.progress.incoming.status, 'RECEIVED');
  assert.equal((await get(dave, memberId)).body.progress.outgoing.status, 'RECEIVED');
  assert.equal((await get(alice, memberId)).body.progress.incoming.status, 'PURCHASED');
  const daveEvents = (await api('GET', eventsPath, dave)).body.events;
  assert(daveEvents[0].giftNotices.some((notice) => notice.direction === 'outgoing' && notice.status === 'RECEIVED'));
  const aliceEvents = (await api('GET', eventsPath, alice)).body.events;
  assert(aliceEvents[0].giftNotices.some((notice) => notice.direction === 'incoming' && notice.status === 'PURCHASED'));
  privateResponse(daveEvents); privateResponse(aliceEvents);

  const requested = (await api('POST', eventDropoutRequestPath, alice, memberId)).body.request;
  const input = { ...await removal(id, alice), action: 'approve', requestId: requested.id };
  const before = await stored(id);
  const challenge = await dropout(id, input);
  assert.equal(challenge.status, 409);
  assert.deepEqual(challenge.body.confirmation, { trackingRevision: before.trackingRevision, affectedGifts: 2 });
  assert.deepEqual(await stored(id), before);
  assert(await getMembership(alice, memberId).then(({ dropoutRequest }) => dropoutRequest));
  assert.equal(await archive(id, 1), undefined);

  // Progress changed after the organizer saw the first warning. Old confirmation cannot authorize the repair.
  assert.equal((await update(carol, memberId, 'outgoing', 'PURCHASED', 0)).status, 200);
  const stale = await dropout(id, { ...input, confirmGiftImpact: { trackingRevision: challenge.body.confirmation.trackingRevision } });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.confirmation.affectedGifts, 2);
  assert.equal(stale.body.confirmation.trackingRevision, before.trackingRevision + 1);
  const applied = await dropout(id, { ...input, confirmGiftImpact: { trackingRevision: stale.body.confirmation.trackingRevision } });
  assert.equal(applied.status, 200, JSON.stringify(applied));
  assert.equal(applied.body.event.assignmentVersion, 2);
  assert.equal(applied.body.event.participants, 4);
  privateResponse(applied.body);
  const archived = await archive(id, 1);
  assert.equal(archived.gifts.length, 2);
  assert.equal(archived.gifts.find(({ santaId }) => santaId === owner).tracking.status, 'PURCHASED');
  assert.equal(archived.gifts.find(({ santaId }) => santaId === alice).tracking.status, 'SHIPPED');
  const ownerView = (await get(owner, id)).body.progress;
  const bobView = (await get(bob, memberId)).body.progress;
  assert.deepEqual(ownerView.outgoing, { status: 'PENDING', revision: 0 });
  assert.equal(ownerView.incoming.status, 'RECEIVED');
  assert.deepEqual(ownerView.aggregate, { PENDING: 1, PURCHASED: 1, SHIPPED: 1, RECEIVED: 1, total: 4 });
  assert.equal(ownerView.history[0].direction, 'outgoing');
  assert.equal(ownerView.history[0].status, 'PURCHASED');
  assert.equal(ownerView.warnings[0].direction, 'outgoing');
  assert.equal(bobView.outgoing.status, 'SHIPPED');
  assert.equal(bobView.outgoing.revision, 2);
  assert.equal(bobView.incoming.status, 'PENDING');
  assert.equal(bobView.history[0].direction, 'incoming');
  assert.equal(bobView.history[0].status, 'SHIPPED');
  assert.equal(bobView.warnings[0].direction, 'incoming');
  assert.deepEqual((await get(carol, memberId)).body.progress.warnings, []);
  assert.equal((await get(alice, memberId)).status, 404);
  assert.equal((await update(alice, memberId, 'outgoing', 'PURCHASED', 0, 2)).status, 404);
  assert.equal((await update(owner, id, 'outgoing', 'SHIPPED', 1, 1)).status, 409);
  assert.equal((await update(bob, memberId, 'incoming', 'RECEIVED', 2, 2)).status, 409);
  privateResponse(ownerView); privateResponse(bobView);

  const secondInput = await removal(id, bob);
  const secondConfirmation = await dropout(id, secondInput);
  assert.equal(secondConfirmation.body.confirmation.affectedGifts, 1);
  assert.equal((await dropout(id, { ...secondInput, confirmGiftImpact: { trackingRevision: secondConfirmation.body.confirmation.trackingRevision } })).status, 200);
  const history = (await get(owner, id)).body.progress;
  assert.deepEqual(history.history.map(({ status }) => status), ['PENDING', 'PURCHASED']);
  assert.equal(history.warnings[0].status, 'PURCHASED');
  assert.equal((await get(carol, memberId)).body.progress.warnings[0].status, 'SHIPPED');
  assert.equal((await get(carol, memberId)).body.progress.outgoing.status, 'PURCHASED');
  assert.equal((await get(dave, memberId)).body.progress.outgoing.status, 'RECEIVED');
  assert.equal((await lifecycle(id, 'complete')).status, 200);
  assert.equal((await get(owner, id)).body.progress.canEdit, false);
  assert.equal((await update(owner, id, 'outgoing', 'PURCHASED', 0, 3)).status, 409);

  // A gift status write while a dropout transaction is paused invalidates that transaction.
  const race = await prepare('Concurrent gift and dropout', [owner, alice, bob, carol]);
  const raceInput = await removal(race.id, alice);
  const send = db.send;
  const entered = Promise.withResolvers(); const release = Promise.withResolvers();
  db.send = async function (command, ...args) {
    if (command.input.TransactItems?.some(({ Put }) => Put?.Item.id.startsWith('GIFT_HISTORY#'))) { entered.resolve(true); await release.promise; }
    return send.call(this, command, ...args);
  };
  const inFlight = dropout(race.id, raceInput);
  try {
    assert.equal(await Promise.race([entered.promise, inFlight.then(() => false)]), true);
    assert.equal((await update(owner, race.id, 'outgoing', 'PURCHASED', 0)).status, 200);
  } finally { db.send = send; release.resolve(); }
  assert.equal((await inFlight).status, 409);
  assert.equal(await archive(race.id, 1), undefined);
  assert.equal((await stored(race.id)).version, 1);
  assert.equal((await get(owner, race.id)).body.progress.outgoing.status, 'PURCHASED');
  assert.equal((await dropout(race.id, raceInput)).body.confirmation.affectedGifts, 1);
  console.log('Gift tracking integration passed: authorization, lifecycle, concurrent and duplicate updates, private directions, aggregate reporting, dropout confirmation, archived tracking, warnings and stale repair protection.');
} finally {
  await client.send(new DeleteTableCommand({ TableName }));
  client.destroy();
}

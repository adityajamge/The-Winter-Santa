import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { CreateTableCommand, DeleteTableCommand, DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { GetCommand } from '@aws-sdk/lib-dynamodb';
import { eventDetailsPath, eventDrawPath, eventExclusionsPath, eventInvitationPath, eventLifecyclePath, eventMembershipPath, eventParticipantPath, eventParticipantsPath, eventRecipientPath, eventsOwnerIndex, eventsPath, eventWishlistPath, invitationJoinPath, invitationPreviewPath, membersByEventIndex } from '../src/exchanges-contract.ts';

const endpoint = new URL(process.argv[2] ?? 'http://127.0.0.1:8189');
assert.equal(endpoint.href, `http://127.0.0.1:${endpoint.port}/`, 'Use a DynamoDB Local loopback URL with a port.');
const nonce = randomUUID().replaceAll('-', '');
const TableName = `DrawTest${nonce}`;
Object.assign(process.env, {
  AWS_REGION: 'us-east-1', AWS_ACCESS_KEY_ID: nonce, AWS_SECRET_ACCESS_KEY: nonce,
  AWS_ENDPOINT_URL_DYNAMODB: endpoint.href, AWS_IGNORE_CONFIGURED_ENDPOINT_URLS: 'false', EVENTS_TABLE_NAME: TableName,
});
delete process.env.AWS_SESSION_TOKEN;
delete process.env.USER_POOL_ID;
const { handler } = await import('../src/lambda.ts');
const { db, eventKey, memberEventId } = await import('../src/exchanges.ts');
const client = new DynamoDBClient({ endpoint: endpoint.href, region: 'us-east-1', credentials: { accessKeyId: nonce, secretAccessKey: nonce } });
const owner = 'organizer';
const alice = 'alice';
const bob = 'bob';
const carol = 'carol';
const stranger = 'stranger';

async function api(method, path, user, eventId, data, participantId) {
  const authorizer = user ? { jwt: { claims: { sub: user, token_use: 'access' } } } : undefined;
  const result = await handler({ routeKey: `${method} ${path}`, requestContext: { authorizer }, pathParameters: { eventId, participantId },
    queryStringParameters: { recipientId: stranger }, body: data === undefined ? undefined : JSON.stringify(data) });
  return { status: result.statusCode, body: JSON.parse(result.body) };
}
const create = async name => (await api('POST', eventsPath, owner, undefined, { requestId: randomUUID(), name, budget: 700, drawDate: '2030-12-24' })).body.event.id;
const lifecycle = (id, action) => api('POST', eventLifecyclePath, owner, id, { action });
const invite = async id => (await api('POST', eventInvitationPath, owner, id)).body.invitation.token;
const join = (token, user) => api('POST', invitationJoinPath, user, undefined, { token });
const details = (id, user = owner) => api('GET', eventDetailsPath, user, id);
const roster = async (id, user = owner) => (await api('GET', eventParticipantsPath, user, id)).body.roster;
const exclusions = (method, id, user, firstId, secondId) => api(method, eventExclusionsPath, user, id, { firstId, secondId });
const draw = (id, user = owner) => api('POST', eventDrawPath, user, id);
const reveal = (id, user) => api('GET', eventRecipientPath, user, id, { recipientId: stranger });
const drawRecord = async id => (await db.send(new GetCommand({ TableName, Key: { id: `DRAW#${memberEventId({ id: eventKey(owner, id) })}` }, ConsistentRead: true }))).Item;
const index = (IndexName, key) => ({ IndexName, Projection: { ProjectionType: 'ALL' }, KeySchema: [{ AttributeName: key, KeyType: 'HASH' }, { AttributeName: 'createdAt', KeyType: 'RANGE' }] });
await client.send(new CreateTableCommand({
  TableName, BillingMode: 'PAY_PER_REQUEST', KeySchema: [{ AttributeName: 'id', KeyType: 'HASH' }],
  AttributeDefinitions: ['id', 'eventOwnerId', 'eventKey', 'createdAt'].map(AttributeName => ({ AttributeName, AttributeType: 'S' })),
  GlobalSecondaryIndexes: [index(eventsOwnerIndex, 'eventOwnerId'), index(membersByEventIndex, 'eventKey')],
}));

try {
  const id = await create('Draw exchange');
  const other = await create('Unrelated exchange');
  assert.equal((await api('POST', eventDrawPath, undefined, id)).status, 401);
  assert.equal((await draw(id, stranger)).status, 404);
  assert.equal((await draw(id)).status, 409);
  await lifecycle(id, 'close-registration');
  assert.match((await draw(id)).body.message, /three/);
  await lifecycle(id, 'reopen-registration');
  const token = await invite(id);
  const memberId = (await join(token, alice)).body.eventId;
  assert.equal((await join(token, bob)).status, 200);
  assert.equal((await draw(memberId, alice)).status, 404);
  assert.equal((await reveal(memberId, alice)).status, 409);
  assert.equal((await exclusions('GET', memberId, alice)).status, 404);
  assert.equal((await exclusions('POST', id, stranger, alice, bob)).status, 404);
  assert.equal((await exclusions('POST', id, owner, owner, owner)).status, 400);
  assert.equal((await exclusions('POST', id, owner, owner, stranger)).status, 409);
  assert.equal((await exclusions('POST', id, owner, owner, alice)).status, 200);
  assert.equal((await exclusions('POST', id, owner, alice, owner)).status, 409);
  assert.equal((await details(id)).body.event.exclusions, 1);
  assert.deepEqual((await exclusions('GET', id, owner)).body.rules, [{ firstId: alice, secondId: owner }]);
  assert.equal((await details(other)).body.event.exclusions, 0);
  await lifecycle(id, 'close-registration');
  assert.match((await draw(id)).body.message, /No valid/);
  assert.equal((await details(id)).body.event.status, 'scheduled');
  assert.equal(await drawRecord(id), undefined);

  await lifecycle(id, 'reopen-registration');
  assert.equal((await join(token, carol)).status, 200);
  assert.equal((await exclusions('POST', id, owner, bob, carol)).status, 200);
  const carolMembership = (await roster(id)).participants.find(({ id }) => id === carol);
  assert.equal((await api('DELETE', eventParticipantPath, owner, id, { version: carolMembership.version }, carol)).status, 200);
  assert.equal((await exclusions('GET', id, owner)).body.rules.length, 1);
  assert.equal((await reveal(memberId, carol)).status, 404);
  assert.equal((await exclusions('DELETE', id, owner, bob, carol)).status, 404);
  // Carol's departed enrollment cannot be used; a fourth member makes the exclusion satisfiable.
  const dave = 'dave';
  assert.equal((await join(token, dave)).status, 200);
  await lifecycle(id, 'close-registration');

  // Hold a draw transaction across a leave and rejoin with the same participant count.
  const send = db.send;
  const entered = Promise.withResolvers(); const release = Promise.withResolvers();
  db.send = async function (command, ...args) {
    if (command.input.TransactItems?.some(({ Put }) => Put?.Item.id.startsWith('DRAW#'))) {
      entered.resolve(true);
      await release.promise;
    }
    return send.call(this, command, ...args);
  };
  const inFlight = draw(id);
  try {
    assert.equal(await Promise.race([entered.promise, inFlight.then(() => false)]), true);
    const bobMembership = (await roster(memberId, bob)).participants.find(({ isYou }) => isYou);
    assert.equal((await api('DELETE', eventMembershipPath, bob, memberId, { version: bobMembership.version })).status, 200);
    await lifecycle(id, 'reopen-registration');
    assert.equal((await join(token, bob)).status, 200);
    await lifecycle(id, 'close-registration');
    assert.equal((await details(id)).body.event.participants, 4);
  } finally { db.send = send; release.resolve(); }
  assert.equal((await inFlight).status, 409);
  assert.equal(await drawRecord(id), undefined);
  assert.equal((await details(id)).body.event.status, 'scheduled');

  // A concurrent exclusion edit also invalidates the draw's snapshot.
  const pairEntered = Promise.withResolvers(); const pairRelease = Promise.withResolvers();
  db.send = async function (command, ...args) {
    if (command.input.TransactItems?.some(({ Put }) => Put?.Item.id.startsWith('DRAW#'))) { pairEntered.resolve(true); await pairRelease.promise; }
    return send.call(this, command, ...args);
  };
  const pairDraw = draw(id);
  try {
    assert.equal(await Promise.race([pairEntered.promise, pairDraw.then(() => false)]), true);
    assert.equal((await exclusions('POST', id, owner, bob, dave)).status, 200);
  } finally { db.send = send; pairRelease.resolve(); }
  assert.equal((await pairDraw).status, 409);
  assert.equal(await drawRecord(id), undefined);

  const members = [owner, alice, bob, dave];
  for (const member of members) {
    const draft = { revision: null, preferences: `Private preferences of ${member}`, interests: `Interest of ${member}`, avoid: `Avoidance of ${member}`, items: [{ id: randomUUID(), name: `Gift for ${member}`, description: 'Gift description', estimatedPrice: 300, preference: 'high' }] };
    assert.equal((await api('PUT', eventWishlistPath, member, member === owner ? id : memberId, draft)).status, 200);
  }
  assert.equal((await roster(id)).readyCount, 0, 'Readiness cannot be required.');
  const competing = await Promise.all([draw(id), draw(id)]);
  assert.deepEqual(competing.map(({ status }) => status).sort(), [200, 409]);
  const success = competing.find(({ status }) => status === 200).body;
  assert.equal(success.event.status, 'active');
  assert(!JSON.stringify(success).includes('assignments'));
  const stored = await drawRecord(id);
  assert.equal(stored.assignments.length, 4);
  assert.deepEqual(stored.assignments.map(({ santaId }) => santaId).sort(), [...members].sort());
  assert.deepEqual(stored.assignments.map(({ recipientId }) => recipientId).sort(), [...members].sort());
  assert(stored.assignments.every(({ santaId, recipientId }) => santaId !== recipientId));
  assert(stored.assignments.every(({ santaId, recipientId }) => ![[owner, alice], [bob, dave]].some(([a, b]) => (santaId === a && recipientId === b) || (santaId === b && recipientId === a))));
  assert.equal((await draw(id)).status, 409);
  assert.equal((await exclusions('POST', id, owner, bob, alice)).status, 409);
  assert.equal((await exclusions('DELETE', id, owner, owner, alice)).status, 409);
  assert.equal((await join(token, stranger)).status, 409);
  assert.equal((await reveal(memberId, stranger)).status, 404);
  assert.equal((await reveal(memberId, carol)).status, 404);
  assert.equal((await reveal(id, alice)).status, 404);
  assert.equal((await reveal(memberId, owner)).status, 404);
  assert.equal((await api('GET', eventRecipientPath, undefined, id)).status, 401);

  for (const { santaId, recipientId } of stored.assignments) {
    const response = await reveal(santaId === owner ? id : memberId, santaId);
    assert.equal(response.status, 200, JSON.stringify(response));
    assert.deepEqual(Object.keys(response.body.recipient).sort(), ['assignmentVersion', 'budget', 'name', 'wishlist']);
    assert.equal(response.body.recipient.wishlist.preferences, `Private preferences of ${recipientId}`);
    assert.equal(response.body.recipient.wishlist.items[0].name, `Gift for ${recipientId}`);
    assert(!JSON.stringify(response.body).includes('assignments'));
  }
  assert(!JSON.stringify((await roster(id))).includes('Private preferences'));
  assert(!JSON.stringify((await api('GET', eventsPath, owner)).body).includes('assignments'));
  assert.equal((await api('POST', invitationPreviewPath, undefined, undefined, { token })).status, 409);
  assert.equal((await lifecycle(id, 'complete')).status, 200);
  assert.equal((await reveal(id, owner)).status, 200);
  console.log('Secret Santa integration passed: exclusions, impossible matching, membership and rule revision races, duplicate draw prevention, atomic storage, and private recipient authorization.');
} finally {
  await client.send(new DeleteTableCommand({ TableName }));
  client.destroy();
}

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { CreateTableCommand, DeleteTableCommand, DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { eventDetailsPath, eventDrawPath, eventDropoutRequestPath, eventDropoutsPath, eventExclusionsPath, eventInvitationPath, eventLifecyclePath, eventParticipantsPath, eventRecipientPath, eventsOwnerIndex, eventsPath, eventWishlistPath, invitationJoinPath, membersByEventIndex } from '../src/exchanges-contract.ts';

const endpoint = new URL(process.argv[2] ?? 'http://127.0.0.1:8189');
assert.equal(endpoint.href, `http://127.0.0.1:${endpoint.port}/`, 'Use a DynamoDB Local loopback URL with a port.');
const nonce = randomUUID().replaceAll('-', '');
const TableName = `DropoutTest${nonce}`;
Object.assign(process.env, {
  AWS_REGION: 'us-east-1', AWS_ACCESS_KEY_ID: nonce, AWS_SECRET_ACCESS_KEY: nonce,
  AWS_ENDPOINT_URL_DYNAMODB: endpoint.href, AWS_IGNORE_CONFIGURED_ENDPOINT_URLS: 'false', EVENTS_TABLE_NAME: TableName,
});
delete process.env.AWS_SESSION_TOKEN;
delete process.env.USER_POOL_ID;
const { handler } = await import('../src/lambda.ts');
const { db, eventKey, getMembership, readDrawRecord, drawKey } = await import('../src/exchanges.ts');
const { repairAssignments } = await import('../src/matching.ts');
const client = new DynamoDBClient({ endpoint: endpoint.href, region: 'us-east-1', credentials: { accessKeyId: nonce, secretAccessKey: nonce } });
const owner = 'organizer';
const alice = 'alice';
const bob = 'bob';
const carol = 'carol';
const dave = 'dave';
const eve = 'eve';
const stranger = 'stranger';

async function api(method, path, user, id, data) {
  const result = await handler({ routeKey: `${method} ${path}`, pathParameters: { eventId: id },
    requestContext: { authorizer: user ? { jwt: { claims: { sub: user, token_use: 'access' } } } : undefined },
    body: data === undefined ? undefined : JSON.stringify(data) });
  return { status: result.statusCode, body: JSON.parse(result.body) };
}
const event = (id, user = owner) => api('GET', eventDetailsPath, user, id);
const roster = async (id, user = owner) => (await api('GET', eventParticipantsPath, user, id)).body.roster;
const reveal = (id, user) => api('GET', eventRecipientPath, user, id);
const request = (id, user) => api('POST', eventDropoutRequestPath, user, id);
const remove = (id, input, user = owner) => api('POST', eventDropoutsPath, user, id, input);
const lifecycle = (id, action) => api('POST', eventLifecyclePath, owner, id, { action });
const stored = (id) => readDrawRecord({ id: eventKey(owner, id) });
const versionOf = async (id, participantId) => {
  const current = await roster(id);
  return { participantId, membershipVersion: current.participants.find((member) => member.id === participantId).version, assignmentVersion: current.assignmentVersion, action: 'remove' };
};

async function prepare(name, ids, rules = [], legacy = false) {
  const { body: { event: { id } } } = await api('POST', eventsPath, owner, undefined, { requestId: randomUUID(), name, budget: 600, drawDate: '2030-12-24' });
  const { body: { invitation: { token } } } = await api('POST', eventInvitationPath, owner, id);
  let memberId;
  for (const user of ids.slice(1)) {
    const joined = await api('POST', invitationJoinPath, user, undefined, { token });
    assert.equal(joined.status, 200);
    memberId = joined.body.eventId;
  }
  for (const rule of rules) assert.equal((await api('POST', eventExclusionsPath, owner, id, rule)).status, 200);
  for (const user of ids) {
    const wishlist = { revision: null, items: [], preferences: `Private ${user}`, interests: `Interest ${user}`, avoid: '' };
    assert.equal((await api('PUT', eventWishlistPath, user, user === owner ? id : memberId, wishlist)).status, 200);
  }
  assert.equal((await lifecycle(id, 'close-registration')).status, 200);
  assert.equal((await api('POST', eventDrawPath, owner, id)).status, 200);
  // Replace the randomized draw with a known valid cycle in this isolated fixture.
  const assignments = ids.map((santaId, index) => ({ santaId, recipientId: ids[(index + 1) % ids.length] }));
  const update = legacy ? 'SET assignments = :assignments REMOVE #version' : 'SET assignments = :assignments';
  await db.send(new UpdateCommand({ TableName, Key: { id: drawKey({ id: eventKey(owner, id) }) }, UpdateExpression: update,
    ExpressionAttributeValues: { ':assignments': assignments }, ExpressionAttributeNames: legacy ? { '#version': 'version' } : undefined }));
  return { id, memberId, assignments, rules };
}

function checkMatching(draw, remaining, rules) {
  assert.deepEqual(draw.assignments.map(({ santaId }) => santaId).sort(), [...remaining].sort());
  assert.deepEqual(draw.assignments.map(({ recipientId }) => recipientId).sort(), [...remaining].sort());
  assert(draw.assignments.every(({ santaId, recipientId }) => santaId !== recipientId && !rules.some(({ firstId, secondId }) =>
    (santaId === firstId && recipientId === secondId) || (santaId === secondId && recipientId === firstId))));
}

const index = (IndexName, key) => ({ IndexName, Projection: { ProjectionType: 'ALL' }, KeySchema: [{ AttributeName: key, KeyType: 'HASH' }, { AttributeName: 'createdAt', KeyType: 'RANGE' }] });
await client.send(new CreateTableCommand({ TableName, BillingMode: 'PAY_PER_REQUEST', KeySchema: [{ AttributeName: 'id', KeyType: 'HASH' }],
  AttributeDefinitions: ['id', 'eventOwnerId', 'eventKey', 'createdAt'].map(AttributeName => ({ AttributeName, AttributeType: 'S' })),
  GlobalSecondaryIndexes: [index(eventsOwnerIndex, 'eventOwnerId'), index(membersByEventIndex, 'eventKey')],
}));

try {
  const direct = await prepare('Direct repair', [owner, alice, bob, carol, dave], [], true);
  const { id, memberId } = direct;
  assert.equal((await request(memberId, undefined)).status, 401);
  assert.equal((await request(id, owner)).status, 403);
  assert.equal((await request(memberId, stranger)).status, 404);
  assert.equal((await request(id, alice)).status, 404);
  const requests = await Promise.all([request(memberId, alice), request(memberId, alice)]);
  assert(requests.every(({ status }) => status === 200));
  assert.deepEqual(requests[0].body.request, requests[1].body.request);
  const requested = requests[0].body.request;
  assert.equal((await roster(id)).participants.find(({ id }) => id === alice).dropoutRequest.id, requested.id);
  assert.equal((await roster(memberId, bob)).participants.find(({ id }) => id === alice).dropoutRequest, undefined);
  assert.equal((await roster(memberId, alice)).participants.find(({ isYou }) => isYou).dropoutRequest.id, requested.id);
  const approval = { ...await versionOf(id, alice), action: 'approve', requestId: requested.id };
  assert.equal(approval.assignmentVersion, 1, 'Existing draws without a version are version one.');
  assert.equal((await remove(memberId, approval, alice)).status, 404);
  assert.equal((await remove(id, approval, stranger)).status, 404);
  assert.equal((await remove(id, { ...approval, requestId: randomUUID() })).status, 409);
  assert.equal((await remove(id, { ...approval, assignmentVersion: 2 })).status, 409);
  assert.equal((await remove(id, { ...approval, membershipVersion: 'stale' })).status, 409);

  // Hold a recipient read after the old private wishlist was read. Approval changes
  // the recipient before the final assignment-version check can return it.
  const send = db.send;
  const entered = Promise.withResolvers(); const release = Promise.withResolvers();
  db.send = async function (command, ...args) {
    if (command.input.ProjectionExpression === 'id, #drawVersion' && command.input.Key?.id === drawKey({ id: eventKey(owner, id) })) {
      entered.resolve(true); await release.promise;
    }
    return send.call(this, command, ...args);
  };
  const revealDuringDropout = reveal(id, owner);
  let approved;
  try {
    assert.equal(await Promise.race([entered.promise, revealDuringDropout.then(() => false)]), true);
    approved = await remove(id, approval);
    assert.equal(approved.status, 200, JSON.stringify(approved));
  } finally { db.send = send; release.resolve(); }
  assert.equal((await revealDuringDropout).body.recipient.wishlist.preferences, `Private ${bob}`);
  assert.equal(approved.body.event.participants, 4);
  assert.equal(approved.body.event.assignmentVersion, 2);
  assert(!JSON.stringify(approved).includes('assignments'));
  const first = await stored(id);
  checkMatching(first, [owner, bob, carol, dave], []);
  assert.equal(first.version, 2);
  assert.equal(first.assignments.find(({ santaId }) => santaId === owner).recipientId, bob);
  assert.deepEqual(first.assignments.filter(({ recipientChange }) => recipientChange).map(({ santaId }) => santaId), [owner]);
  assert.equal((await getMembership(alice, memberId)).state, 'left');
  assert.equal((await remove(id, approval)).status, 404);
  assert.equal((await reveal(memberId, alice)).status, 404);
  assert.equal((await api('GET', eventWishlistPath, alice, memberId)).status, 404);
  assert.deepEqual((await api('GET', eventsPath, alice)).body.events, []);
  assert.equal((await event(id)).body.event.recipientChange.version, 2);
  assert.equal((await event(memberId, bob)).body.event.recipientChange, undefined);
  assert.equal((await reveal(id, owner)).body.recipient.recipientChange.version, 2);
  assert.equal((await reveal(memberId, bob)).body.recipient.recipientChange, undefined);

  assert.equal((await remove(id, await versionOf(id, bob))).status, 200);
  const second = await stored(id);
  checkMatching(second, [owner, carol, dave], []);
  assert.equal(second.version, 3);
  assert.equal(second.assignments.find(({ santaId }) => santaId === owner).recipientId, carol);
  assert.equal((await getMembership(bob, memberId)).state, 'removed');
  assert.equal((await request(memberId, carol)).status, 409);
  assert.match((await remove(id, await versionOf(id, carol))).body.message, /three/);
  assert.deepEqual(await stored(id), second);

  const blocked = [{ firstId: owner, secondId: bob }];
  const complex = await prepare('Minimum-cost repair', [owner, alice, bob, carol, dave], blocked);
  const expected = repairAssignments(complex.assignments, alice, blocked);
  assert.equal(expected.method, 'minimum-cost');
  assert.equal((await remove(complex.id, await versionOf(complex.id, alice))).status, 200);
  const repaired = await stored(complex.id);
  checkMatching(repaired, [owner, bob, carol, dave], blocked);
  assert.deepEqual(repaired.assignments.map(({ santaId, recipientId }) => ({ santaId, recipientId })), expected.assignments);
  for (const assignment of repaired.assignments) {
    const wasChanged = complex.assignments.find(({ santaId }) => santaId === assignment.santaId).recipientId !== assignment.recipientId;
    const view = await reveal(assignment.santaId === owner ? complex.id : complex.memberId, assignment.santaId);
    assert.equal(view.body.recipient.wishlist.preferences, `Private ${assignment.recipientId}`);
    assert.equal(Boolean(view.body.recipient.recipientChange), wasChanged);
    assert(!JSON.stringify(view).includes('assignments'));
  }

  const impossible = await prepare('Impossible dropout', [owner, alice, bob, carol], blocked);
  const original = await stored(impossible.id);
  const impossibleMember = await getMembership(alice, impossible.memberId);
  assert.match((await request(impossible.memberId, alice)).body.message, /impossible/);
  assert.match((await remove(impossible.id, await versionOf(impossible.id, alice))).body.message, /impossible/);
  assert.deepEqual(await stored(impossible.id), original);
  assert.deepEqual(await getMembership(alice, impossible.memberId), impossibleMember);
  assert.equal((await event(impossible.id)).body.event.participants, 4);

  const concurrent = await prepare('Concurrent withdrawals', [owner, alice, bob, carol, dave, eve]);
  const firstInput = await versionOf(concurrent.id, alice);
  const secondInput = await versionOf(concurrent.id, bob);
  const simultaneous = await Promise.all([remove(concurrent.id, firstInput), remove(concurrent.id, secondInput)]);
  assert.deepEqual(simultaneous.map(({ status }) => status).sort(), [200, 409]);
  const after = await stored(concurrent.id);
  assert.equal(after.version, 2);
  assert.equal(after.assignments.length, 5);
  assert.equal((await event(concurrent.id)).body.event.participants, 5);
  const remaining = after.assignments.map(({ santaId }) => santaId);
  checkMatching(after, remaining, []);
  assert.equal([alice, bob].filter((participant) => !remaining.includes(participant)).length, 1);
  assert.equal((await remove(concurrent.id, { ...firstInput, participantId: owner })).status, 403);
  assert.equal((await lifecycle(concurrent.id, 'complete')).status, 200);
  assert.equal((await request(concurrent.memberId, carol)).status, 409);
  assert.equal((await remove(concurrent.id, { ...await versionOf(concurrent.id, carol), action: 'remove' })).status, 409);
  assert.equal((await reveal(concurrent.id, owner)).status, 200);
  console.log('Dropout integration passed: direct and minimum-cost repair, impossible dropout, legacy versions, duplicate requests, sequential and concurrent withdrawals, stale reveal protection, private notices and authorization.');
} finally {
  await client.send(new DeleteTableCommand({ TableName }));
  client.destroy();
}

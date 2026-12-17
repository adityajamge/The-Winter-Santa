import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { CreateTableCommand, DeleteTableCommand, DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { eventDetailsPath, eventInvitationPath, eventLifecyclePath, eventMembershipPath, eventParticipantPath, eventParticipantsPath, eventsOwnerIndex, eventsPath, invitationJoinPath, invitationPreviewPath, membersByEventIndex, participantApprovalPath } from '../src/exchanges-contract.ts';

// Run against an isolated DynamoDB Local server. The suite owns its test table.
const endpoint = new URL(process.argv[2] ?? 'http://127.0.0.1:8189');
assert.equal(endpoint.href, `http://127.0.0.1:${endpoint.port}/`, 'Use a DynamoDB Local loopback URL with a port.');
const nonce = randomUUID().replaceAll('-', '');
const TableName = `LifecycleTest${nonce}`;
const credentials = { accessKeyId: nonce, secretAccessKey: nonce };
Object.assign(process.env, {
  AWS_REGION: 'us-east-1', AWS_ACCESS_KEY_ID: credentials.accessKeyId, AWS_SECRET_ACCESS_KEY: credentials.secretAccessKey,
  AWS_ENDPOINT_URL_DYNAMODB: endpoint.href, AWS_IGNORE_CONFIGURED_ENDPOINT_URLS: 'false', EVENTS_TABLE_NAME: TableName,
});
delete process.env.AWS_SESSION_TOKEN;
delete process.env.USER_POOL_ID;

const { handler } = await import('../src/lambda.ts');
const { db, eventKey } = await import('../src/exchanges.ts');
const client = new DynamoDBClient({ endpoint: endpoint.href, region: 'us-east-1', credentials });
const owner = 'test-organizer';
const guest = 'test-guest';
const stranger = 'test-stranger';
const invitee = 'test-invitee';

async function api(method, path, user, payload, eventId, participantId) {
  const authorizer = user ? { jwt: { claims: { sub: user, token_use: 'access' } } } : undefined;
  const response = await handler({
    routeKey: `${method} ${path}`, requestContext: { authorizer }, pathParameters: { eventId, participantId },
    body: payload === undefined ? undefined : JSON.stringify(payload),
  });
  return { status: response.statusCode, body: JSON.parse(response.body) };
}

const create = (name) => api('POST', eventsPath, owner, { requestId: randomUUID(), name, budget: 800, drawDate: '2000-12-24' });
const change = (id, action, user = owner) => api('POST', eventLifecyclePath, user, { action }, id);
const details = (id, user = owner) => api('GET', eventDetailsPath, user, undefined, id);
const issue = (id, method = 'POST') => api(method, eventInvitationPath, owner, undefined, id);
const preview = (token) => api('POST', invitationPreviewPath, undefined, { token });
const join = (token, user) => api('POST', invitationJoinPath, user, { token });
const roster = (id, user = owner) => api('GET', eventParticipantsPath, user, undefined, id);

async function setFixture(id, UpdateExpression, ExpressionAttributeValues) {
  await db.send(new UpdateCommand({
    TableName, Key: { id: eventKey(owner, id) }, UpdateExpression, ExpressionAttributeValues,
    ExpressionAttributeNames: UpdateExpression.includes('#status') ? { '#status': 'status' } : undefined,
  }));
}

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
  const { body: { event } } = await create('Lifecycle test exchange');
  const id = event.id;
  assert.equal(event.status, 'scheduled');
  assert.equal(event.registrationState, 'open');
  assert.equal((await change(id, 'complete')).status, 409, 'A past draw date must not activate the event.');
  assert.equal((await change(id, 'activate')).status, 400);
  assert.equal((await change(id, 'close-registration', stranger)).status, 404);
  assert.equal((await api('POST', eventLifecyclePath, undefined, { action: 'cancel' }, id)).status, 401);

  await setFixture(id, 'REMOVE exchange.registrationState');
  assert.equal((await details(id)).body.event.registrationState, 'open');
  const { token } = (await issue(id)).body.invitation;
  assert.equal((await preview(token)).body.invitation.registrationState, 'open');
  const guestId = (await join(token, guest)).body.eventId;
  assert.equal((await change(guestId, 'cancel', guest)).status, 404);

  // Pause a real join after it reads open registration, then let closure win the write race.
  const send = db.send;
  const intercepted = Promise.withResolvers();
  const release = Promise.withResolvers();
  db.send = async function (command, ...args) {
    if (command.input.TransactItems?.some(({ Update }) => Update?.UpdateExpression.includes('participants +'))) {
      intercepted.resolve(true);
      await release.promise;
    }
    return send.call(this, command, ...args);
  };
  const inFlight = join(token, invitee);
  try {
    assert.equal(await Promise.race([intercepted.promise, inFlight.then(() => false)]), true);
    assert.equal((await change(id, 'close-registration')).body.event.registrationState, 'closed');
  } finally {
    db.send = send;
    release.resolve();
  }
  assert.equal((await inFlight).status, 409);
  assert.equal((await details(id)).body.event.participants, 2);
  assert.deepEqual((await api('GET', eventsPath, invitee)).body.events, []);

  const closed = (await preview(token)).body.invitation;
  assert.deepEqual(Object.keys(closed).sort(), ['budget', 'drawDate', 'expiresAt', 'name', 'registrationState']);
  assert.equal(closed.registrationState, 'closed');
  assert.equal((await change(id, 'close-registration')).status, 200);
  assert.equal((await issue(id, 'PUT')).status, 409);
  assert.equal((await join(token, guest)).body.eventId, guestId);
  const guestRecord = (await roster(guestId, guest)).body.roster.participants.find(({ isYou }) => isYou);
  assert.equal((await api('DELETE', eventMembershipPath, guest, { version: guestRecord.version }, guestId)).status, 200);
  assert.equal((await join(token, guest)).status, 409);
  assert.equal((await change(id, 'reopen-registration')).body.event.registrationState, 'open');
  assert.equal((await issue(id)).body.invitation.token, token);
  assert.equal((await join(token, guest)).body.eventId, guestId);
  assert.equal((await roster(id)).body.roster.count, 2);

  const version = (await roster(id)).body.roster.participants.find(({ role }) => role === 'participant').version;
  assert.equal((await api('DELETE', eventParticipantPath, owner, { version }, id, guest)).status, 200);
  assert.equal((await join(token, guest)).status, 403);
  const removedVersion = (await roster(id)).body.roster.removed[0].version;
  assert.equal((await api('POST', participantApprovalPath, owner, { version: removedVersion }, id, guest)).status, 200);
  assert.equal((await join(token, guest)).status, 200);

  assert.equal((await change(id, 'cancel')).body.event.status, 'cancelled');
  assert.equal((await change(id, 'cancel')).status, 200);
  assert.equal((await change(id, 'reopen-registration')).status, 409);
  assert.equal((await change(id, 'complete')).status, 409);
  assert.equal((await preview(token)).status, 410);
  assert.equal((await join(token, invitee)).status, 410);
  assert.equal((await details(guestId, guest)).body.event.status, 'cancelled');
  assert.equal((await api('GET', eventsPath, guest)).body.events[0].status, 'cancelled');
  assert.equal((await roster(guestId, guest)).body.roster.canManageMembership, false);
  assert.equal((await api('DELETE', eventMembershipPath, guest, { version }, guestId)).status, 409);

  const activeId = (await create('Draw succeeded fixture')).body.event.id;
  const activeToken = (await issue(activeId)).body.invitation.token;
  // Simulate the persisted result a future successful draw will write.
  await setFixture(activeId, 'SET exchange.#status = :active REMOVE exchange.registrationState', { ':active': 'active' });
  assert.equal((await details(activeId)).body.event.registrationState, 'closed');
  assert.equal((await change(activeId, 'cancel')).status, 409);
  assert.equal((await change(activeId, 'close-registration')).status, 409);
  assert.equal((await join(activeToken, invitee)).status, 409);
  assert.equal((await change(activeId, 'complete')).body.event.status, 'completed');
  assert.equal((await change(activeId, 'complete')).status, 200);
  assert.equal((await change(activeId, 'reopen-registration')).status, 409);

  console.log('Lifecycle integration passed with DynamoDB Local, including the registration closure race and invitation and participant regressions.');
} finally {
  await client.send(new DeleteTableCommand({ TableName }));
  client.destroy();
}

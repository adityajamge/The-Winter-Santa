import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { CreateTableCommand, DeleteTableCommand, DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { CognitoIdentityProviderClient } from '@aws-sdk/client-cognito-identity-provider';
import { UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { eventChatPath, eventDrawPath, eventDropoutsPath, eventInvitationPath, eventLifecyclePath, eventParticipantsPath, eventsOwnerIndex, eventsPath, invitationJoinPath, membersByEventIndex } from '../src/exchanges-contract.ts';

const endpoint = new URL(process.argv[2] ?? 'http://127.0.0.1:8189');
assert.equal(endpoint.href, `http://127.0.0.1:${endpoint.port}/`, 'Use an isolated DynamoDB Local loopback URL.');
const nonce = randomUUID().replaceAll('-', '');
const TableName = `ChatTest${nonce}`;
Object.assign(process.env, { AWS_REGION: 'us-east-1', AWS_ACCESS_KEY_ID: nonce, AWS_SECRET_ACCESS_KEY: nonce, AWS_ENDPOINT_URL_DYNAMODB: endpoint.href, AWS_IGNORE_CONFIGURED_ENDPOINT_URLS: 'false', EVENTS_TABLE_NAME: TableName, USER_POOL_ID: 'isolated-test' });
delete process.env.AWS_SESSION_TOKEN;

const names = { organizer: 'Organizer', alice: 'Alice', bob: 'Bob', carol: 'Carol' };
const originalCognitoSend = CognitoIdentityProviderClient.prototype.send;
CognitoIdentityProviderClient.prototype.send = async function (command) {
  const user = JSON.parse(command.input.Filter.slice('sub = '.length));
  assert(names[user], 'Unexpected Cognito lookup in isolated test.');
  return { Users: [{ Attributes: [{ Name: 'given_name', Value: names[user] }] }] };
};
const { handler } = await import('../src/lambda.ts');
const { db, drawKey, eventKey } = await import('../src/exchanges.ts');
const client = new DynamoDBClient({ endpoint: endpoint.href, region: 'us-east-1', credentials: { accessKeyId: nonce, secretAccessKey: nonce } });

async function api(method, path, user, eventId, body, queryStringParameters) {
  const result = await handler({ routeKey: `${method} ${path}`, pathParameters: { eventId }, queryStringParameters,
    requestContext: { authorizer: user ? { jwt: { claims: { sub: user, token_use: 'access' } } } : undefined },
    body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: result.statusCode, body: JSON.parse(result.body) };
}
const get = (user, id, query) => api('GET', eventChatPath, user, id, undefined, query);
const send = (user, id, channel, text, assignmentVersion, requestId = randomUUID()) => api('POST', eventChatPath, user, id, { channel, text, assignmentVersion, requestId });
const thread = (chat, channel) => chat.body.chat.threads.find((item) => item.channel === channel);
const privateResponse = (response) => assert(!/"(?:senderId|santaId|recipientId|assignments|eventKey|threadKey|requestId)"/.test(JSON.stringify(response)), 'An internal identity or conversation key escaped Lambda.');
const index = (IndexName, key) => ({ IndexName, Projection: { ProjectionType: 'ALL' }, KeySchema: [{ AttributeName: key, KeyType: 'HASH' }, { AttributeName: 'createdAt', KeyType: 'RANGE' }] });

await client.send(new CreateTableCommand({ TableName, BillingMode: 'PAY_PER_REQUEST', KeySchema: [{ AttributeName: 'id', KeyType: 'HASH' }], AttributeDefinitions: ['id', 'eventOwnerId', 'eventKey', 'createdAt'].map(AttributeName => ({ AttributeName, AttributeType: 'S' })), GlobalSecondaryIndexes: [index(eventsOwnerIndex, 'eventOwnerId'), index(membersByEventIndex, 'eventKey')] }));
try {
  const created = await api('POST', eventsPath, 'organizer', undefined, { requestId: randomUUID(), name: 'Chat privacy fixture', budget: 500, drawDate: '2030-12-24' });
  assert.equal(created.status, 201);
  const id = created.body.event.id;
  const invitation = await api('POST', eventInvitationPath, 'organizer', id);
  const token = invitation.body.invitation.token;
  let memberId;
  for (const user of ['alice', 'bob', 'carol']) {
    const joined = await api('POST', invitationJoinPath, user, undefined, { token });
    assert.equal(joined.status, 200);
    memberId = joined.body.eventId;
  }
  assert.equal((await get(undefined, id)).status, 401);
  assert.equal((await get('stranger', memberId)).status, 404);
  assert.deepEqual((await get('alice', memberId)).body.chat.threads.map(({ channel }) => channel), ['group']);
  assert.equal((await send('alice', memberId, 'santa', 'Too early', 1)).status, 404);
  const requestId = randomUUID();
  const first = await send('organizer', id, 'group', 'Welcome to the exchange!', undefined, requestId);
  assert.equal(first.status, 201);
  assert.equal((await send('organizer', id, 'group', 'Welcome to the exchange!', undefined, requestId)).body.message.id, first.body.message.id);
  assert.equal((await send('organizer', id, 'group', 'Different message', undefined, requestId)).status, 409);
  assert.equal(thread(await get('alice', memberId), 'group').messages[0].senderName, 'Organizer');
  assert.equal((await send('alice', memberId, 'group', 'x'.repeat(501))).status, 400);
  for (let index = 0; index < 41; index++) assert.equal((await send('alice', memberId, 'group', `Group message ${index}`)).status, 201);
  const recentGroup = thread(await get('organizer', id), 'group');
  assert.equal(recentGroup.messages.length, 40);
  assert(recentGroup.before);
  const olderGroup = thread(await get('organizer', id, { channel: 'group', before: recentGroup.before }), 'group');
  assert.equal(olderGroup.messages.length, 2);
  assert.equal(olderGroup.before, undefined);
  assert.equal(new Set([...recentGroup.messages, ...olderGroup.messages].map(({ id }) => id)).size, 42);
  assert.equal((await get('organizer', id, { channel: 'group', before: 'invalid' })).status, 400);

  await api('POST', eventLifecyclePath, 'organizer', id, { action: 'close-registration' });
  assert.equal((await api('POST', eventDrawPath, 'organizer', id)).status, 200);
  const assignments = ['organizer', 'alice', 'bob', 'carol'].map((santaId, index) => ({ santaId, recipientId: ['alice', 'bob', 'carol', 'organizer'][index], giftTracking: { status: 'PENDING', revision: 0 } }));
  await db.send(new UpdateCommand({ TableName, Key: { id: drawKey({ id: eventKey('organizer', id) }) }, UpdateExpression: 'SET assignments = :assignments', ExpressionAttributeValues: { ':assignments': assignments } }));

  assert.equal((await send('organizer', id, 'recipient', 'Private gift question', 1)).status, 201);
  assert.equal((await send('alice', memberId, 'santa', 'Private preference reply', 1)).status, 201);
  assert.equal((await send('bob', memberId, 'recipient', 'Unchanged pair chat', 1)).status, 201);
  const alice = await get('alice', memberId);
  const organizer = await get('organizer', id);
  const bob = await get('bob', memberId);
  privateResponse(alice.body);
  privateResponse(organizer.body);
  privateResponse(bob.body);
  assert.equal(thread(alice, 'santa').description, 'Anonymous Santa');
  assert.deepEqual(thread(alice, 'santa').messages.map(({ senderName }) => senderName), ['Anonymous Santa', 'You']);
  assert.equal(thread(organizer, 'recipient').description, 'Alice');
  assert.equal(thread(organizer, 'recipient').messages.find(({ text }) => text === 'Private preference reply').senderName, 'Alice');
  assert(!JSON.stringify(bob.body).includes('Private gift question'));
  assert(!JSON.stringify(thread(alice, 'group')).includes('Private preference reply'));

  const roster = (await api('GET', eventParticipantsPath, 'organizer', id)).body.roster;
  const removed = await api('POST', eventDropoutsPath, 'organizer', id, { participantId: 'alice', membershipVersion: roster.participants.find((person) => person.id === 'alice').version, assignmentVersion: 1, action: 'remove' });
  assert.equal(removed.status, 200);
  assert.equal((await get('alice', memberId)).status, 404);
  assert.equal((await send('alice', memberId, 'group', 'No access', undefined)).status, 404);
  assert.equal((await send('organizer', id, 'recipient', 'Stale private draft', 1)).status, 409);
  const repaired = await get('organizer', id);
  assert.equal(thread(repaired, 'recipient').description, 'Bob');
  assert.deepEqual(thread(repaired, 'recipient').messages, []);
  const bobAfter = await get('bob', memberId);
  assert.deepEqual(thread(bobAfter, 'santa').messages, []);
  assert.equal(thread(bobAfter, 'recipient').messages[0].text, 'Unchanged pair chat');
  assert.equal((await send('organizer', id, 'recipient', 'New private conversation', 2)).status, 201);
  assert.equal(thread(await get('bob', memberId), 'santa').messages[0].senderName, 'Anonymous Santa');
  await api('POST', eventLifecyclePath, 'organizer', id, { action: 'complete' });
  assert.equal((await send('organizer', id, 'group', 'Read-only now', undefined)).status, 409);
  assert.equal((await get('organizer', id)).body.chat.canWrite, false);
  console.log('Chat integration passed: group visibility, private anonymity, recipient visibility, idempotency, dropout isolation and read-only completion.');
} finally {
  CognitoIdentityProviderClient.prototype.send = originalCognitoSend;
  await client.send(new DeleteTableCommand({ TableName }));
  client.destroy();
}

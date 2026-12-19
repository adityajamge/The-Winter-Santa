import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { CreateTableCommand, DeleteTableCommand, DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { CognitoIdentityProviderClient } from '@aws-sdk/client-cognito-identity-provider';
import { connectionsPath } from '../src/connections-contract.ts';
import { directMessageLimits, messagesPath } from '../src/direct-messages-contract.ts';
import { eventsOwnerIndex, membersByEventIndex } from '../src/exchanges-contract.ts';

const endpoint = new URL(process.argv[2] ?? 'http://127.0.0.1:8189');
assert.equal(endpoint.href, `http://127.0.0.1:${endpoint.port}/`, 'Use an isolated DynamoDB Local loopback URL.');
const nonce = randomUUID().replaceAll('-', '');
const TableName = `DirectMessageTest${nonce}`;
Object.assign(process.env, { AWS_REGION: 'us-east-1', AWS_ACCESS_KEY_ID: nonce, AWS_SECRET_ACCESS_KEY: nonce, AWS_ENDPOINT_URL_DYNAMODB: endpoint.href, AWS_IGNORE_CONFIGURED_ENDPOINT_URLS: 'false', EVENTS_TABLE_NAME: TableName, USER_POOL_ID: 'isolated-test' });
delete process.env.AWS_SESSION_TOKEN;
const people = ['alice', 'bob', 'carol', 'dave'];
const fixture = people.map((id) => ({ Enabled: true, UserStatus: 'CONFIRMED', Attributes: [{ Name: 'sub', Value: id }, { Name: 'email', Value: `${id}@example.test` }, { Name: 'given_name', Value: id[0].toUpperCase() + id.slice(1) }] }));
const originalCognitoSend = CognitoIdentityProviderClient.prototype.send;
CognitoIdentityProviderClient.prototype.send = async function (command) {
  const [field, value] = command.input.Filter.split(' = ');
  return { Users: fixture.filter((user) => user.Attributes.some((attribute) => attribute.Name === field && attribute.Value === JSON.parse(value))) };
};
const { handler } = await import('../src/lambda.ts');
const client = new DynamoDBClient({ endpoint: endpoint.href, region: 'us-east-1', credentials: { accessKeyId: nonce, secretAccessKey: nonce } });

async function call(method, path, user, { body, pathParameters, query } = {}) {
  const result = await handler({
    routeKey: `${method} ${path}`, pathParameters, queryStringParameters: query,
    requestContext: { authorizer: user ? { jwt: { claims: { sub: user, token_use: 'access' } } } : undefined },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: result.statusCode, body: JSON.parse(result.body) };
}
const thread = `${messagesPath}/{friendId}`;
const conversations = async (user) => { const result = await call('GET', messagesPath, user); assert.equal(result.status, 200, JSON.stringify(result.body)); return result.body.conversations; };
const open = (user, friendId, query) => call('GET', thread, user, { pathParameters: { friendId }, query });
const send = (user, friendId, text, requestId = randomUUID()) => call('POST', thread, user, { pathParameters: { friendId }, body: { requestId, text } });
const markRead = (user, friendId, readThrough) => call('PUT', `${thread}/read`, user, { pathParameters: { friendId }, body: { readThrough } });
const connect = async (first, second) => {
  const requested = (await call('POST', connectionsPath, first, { body: { targetId: second, action: 'request' } })).body.connection;
  const accepted = await call('POST', connectionsPath, second, { body: { targetId: first, action: 'accept', revision: requested.revision } });
  assert.equal(accepted.body.connection.status, 'connected');
};
const cursor = (message) => `${message.sentAt}#${message.id}`;
const index = (IndexName, key) => ({ IndexName, Projection: { ProjectionType: 'ALL' }, KeySchema: [{ AttributeName: key, KeyType: 'HASH' }, { AttributeName: 'createdAt', KeyType: 'RANGE' }] });

await client.send(new CreateTableCommand({ TableName, BillingMode: 'PAY_PER_REQUEST', KeySchema: [{ AttributeName: 'id', KeyType: 'HASH' }], AttributeDefinitions: ['id', 'eventOwnerId', 'eventKey', 'createdAt'].map((AttributeName) => ({ AttributeName, AttributeType: 'S' })), GlobalSecondaryIndexes: [index(eventsOwnerIndex, 'eventOwnerId'), index(membersByEventIndex, 'eventKey')] }));
try {
  // Authentication and input validation.
  assert.equal((await call('GET', messagesPath, undefined)).status, 401);
  assert.equal((await call('POST', thread, undefined, { pathParameters: { friendId: 'bob' }, body: { requestId: randomUUID(), text: 'hi' } })).status, 401);

  // Strangers, pending requests and yourself are not messageable.
  assert.equal((await send('alice', 'bob', 'hello?')).status, 404);
  assert.equal((await open('alice', 'bob')).status, 404);
  await call('POST', connectionsPath, 'alice', { body: { targetId: 'bob', action: 'request' } });
  assert.equal((await send('alice', 'bob', 'still pending')).status, 404);
  assert.equal((await send('bob', 'alice', 'not yet')).status, 404);
  assert.equal((await send('alice', 'alice', 'me')).status, 404);
  assert.deepEqual(await conversations('alice'), []);

  // Friends see each other in the list and can talk.
  const pending = (await call('POST', connectionsPath, 'alice', { body: { targetId: 'bob', action: 'cancel', revision: (await call('GET', connectionsPath, 'alice')).body.connections[0].revision } }));
  assert.equal(pending.status, 200);
  await connect('alice', 'bob');
  await connect('alice', 'carol');
  assert.deepEqual((await conversations('alice')).map(({ friendId, unread }) => [friendId, unread]), [['bob', 0], ['carol', 0]]);
  assert.equal((await send('alice', 'bob', '   ')).status, 400);
  assert.equal((await send('alice', 'bob', 'x'.repeat(directMessageLimits.text + 1))).status, 400);
  assert.equal((await call('POST', thread, 'alice', { pathParameters: { friendId: 'bob' }, body: { requestId: 'nope', text: 'hi' } })).status, 400);
  assert.equal((await open('alice', 'bob', { before: 'bad' })).status, 400);

  const requestId = randomUUID();
  const first = await send('alice', 'bob', ' Hi Bob ', requestId);
  assert.equal(first.status, 201, JSON.stringify(first.body));
  assert.equal(first.body.message.text, 'Hi Bob');
  assert.equal(first.body.message.isYou, true);
  const retry = await send('alice', 'bob', 'Hi Bob', requestId);
  assert.equal(retry.body.message.id, first.body.message.id, 'A retried request must not create a second message.');
  assert.equal((await send('alice', 'bob', 'Different text', requestId)).status, 409);
  assert.equal((await open('alice', 'bob')).body.thread.messages.length, 1);

  // Bob sees it as unread and as a message from someone else; Carol cannot read the thread.
  assert.deepEqual((await conversations('bob')).map(({ friendId, unread, lastMessage }) => [friendId, unread, lastMessage?.text, lastMessage?.isYou]), [['alice', 1, 'Hi Bob', false]]);
  const bobView = (await open('bob', 'alice')).body.thread;
  assert.deepEqual(bobView.messages.map(({ text, isYou }) => [text, isYou]), [['Hi Bob', false]]);
  assert.equal(bobView.name, 'Alice');
  assert.equal((await open('carol', 'bob')).status, 404);
  assert.equal((await open('dave', 'alice')).status, 404);
  assert.deepEqual((await open('carol', 'alice')).body.thread.messages, []);

  // Replies, ordering and read markers.
  await send('bob', 'alice', 'Hello Alice');
  await send('bob', 'alice', 'Ready for the exchange?');
  assert.equal((await conversations('alice')).find(({ friendId }) => friendId === 'bob').unread, 2);
  const aliceView = (await open('alice', 'bob')).body.thread;
  assert.deepEqual(aliceView.messages.map(({ text }) => text), ['Hi Bob', 'Hello Alice', 'Ready for the exchange?']);
  assert.equal((await conversations('alice'))[0].friendId, 'bob', 'The most recent conversation is listed first.');
  assert.equal((await markRead('alice', 'bob', 'not a cursor')).status, 400);
  assert.equal((await markRead('alice', 'carol', cursor(aliceView.messages[0]))).status, 200);
  assert.equal((await markRead('alice', 'bob', cursor(aliceView.messages[1]))).status, 200);
  assert.equal((await conversations('alice')).find(({ friendId }) => friendId === 'bob').unread, 1);
  assert.equal((await markRead('alice', 'bob', cursor(aliceView.messages[0]))).status, 200);
  assert.equal((await conversations('alice')).find(({ friendId }) => friendId === 'bob').unread, 1, 'An older marker cannot move the read position back.');
  assert.equal((await markRead('alice', 'bob', cursor(aliceView.messages[2]))).status, 200);
  assert.equal((await conversations('alice')).find(({ friendId }) => friendId === 'bob').unread, 0);
  assert.equal((await conversations('bob')).find(({ friendId }) => friendId === 'alice').unread, 1, 'Read state is private to each person.');
  assert.equal((await markRead('dave', 'alice', cursor(aliceView.messages[0]))).status, 404);

  // Pagination returns the newest page first, then earlier messages.
  for (let number = 1; number <= directMessageLimits.pageSize + 5; number++) await send('alice', 'carol', `Message ${number}`);
  const newest = (await open('carol', 'alice')).body.thread;
  assert.equal(newest.messages.length, directMessageLimits.pageSize);
  assert.equal(newest.messages.at(-1).text, `Message ${directMessageLimits.pageSize + 5}`);
  assert(newest.before);
  const older = (await open('carol', 'alice', { before: newest.before })).body.thread;
  assert.deepEqual(older.messages.map(({ text }) => text), ['Message 1', 'Message 2', 'Message 3', 'Message 4', 'Message 5']);
  assert.equal(older.before, undefined);
  assert.equal((await conversations('carol')).find(({ friendId }) => friendId === 'alice').unread, directMessageLimits.pageSize + 5);

  // Concurrent sends all persist exactly once.
  await Promise.all(Array.from({ length: 6 }, (_, number) => send(number % 2 ? 'alice' : 'bob', number % 2 ? 'bob' : 'alice', `Race ${number}`)));
  const racing = (await open('alice', 'bob')).body.thread.messages.map(({ text }) => text).filter((text) => text.startsWith('Race'));
  assert.equal(new Set(racing).size, 6);

  // Removing a friend ends access immediately and preserves history if they reconnect.
  const removal = (await call('GET', connectionsPath, 'alice')).body.connections.find(({ id }) => id === 'carol');
  assert.equal((await call('POST', connectionsPath, 'alice', { body: { targetId: 'carol', action: 'remove', revision: removal.revision } })).status, 200);
  assert.equal((await send('alice', 'carol', 'after removal')).status, 404);
  assert.equal((await send('carol', 'alice', 'after removal')).status, 404);
  assert.equal((await open('carol', 'alice')).status, 404);
  assert(!(await conversations('alice')).some(({ friendId }) => friendId === 'carol'));
  await connect('carol', 'alice');
  assert.equal((await open('carol', 'alice')).body.thread.messages.at(-1).text, `Message ${directMessageLimits.pageSize + 5}`);

  // Blocking ends messaging in both directions without revealing who blocked whom.
  await call('POST', connectionsPath, 'bob', { body: { targetId: 'alice', action: 'block' } });
  for (const [from, to] of [['alice', 'bob'], ['bob', 'alice']]) {
    assert.equal((await send(from, to, 'blocked')).status, 404);
    assert.equal((await open(from, to)).status, 404);
  }
  assert(!(await conversations('alice')).some(({ friendId }) => friendId === 'bob'));
  assert(!(await conversations('bob')).some(({ friendId }) => friendId === 'alice'));

  // Responses never expose internal identifiers.
  const serialized = JSON.stringify([(await open('carol', 'alice')).body, await conversations('carol')]);
  assert(!/"(?:senderId|eventKey|createdAt|recordIds|readThrough|ownerId|peerId)"/.test(serialized), serialized.slice(0, 300));
  console.log('Direct messages integration passed: friend-only access, validation, idempotent sends, privacy, unread markers, pagination, concurrency, removal and blocking.');
} finally {
  CognitoIdentityProviderClient.prototype.send = originalCognitoSend;
  await client.send(new DeleteTableCommand({ TableName }));
  client.destroy();
}

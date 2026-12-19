import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { CreateTableCommand, DeleteTableCommand, DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { CognitoIdentityProviderClient } from '@aws-sdk/client-cognito-identity-provider';
import { connectionDiscoverPath, connectionsPath, connectionSearchPath } from '../src/connections-contract.ts';
import { eventsOwnerIndex, membersByEventIndex } from '../src/exchanges-contract.ts';

const endpoint = new URL(process.argv[2] ?? 'http://127.0.0.1:8189');
assert.equal(endpoint.href, `http://127.0.0.1:${endpoint.port}/`, 'Use an isolated DynamoDB Local loopback URL.');
const nonce = randomUUID().replaceAll('-', '');
const TableName = `ConnectionTest${nonce}`;
Object.assign(process.env, { AWS_REGION: 'us-east-1', AWS_ACCESS_KEY_ID: nonce, AWS_SECRET_ACCESS_KEY: nonce, AWS_ENDPOINT_URL_DYNAMODB: endpoint.href, AWS_IGNORE_CONFIGURED_ENDPOINT_URLS: 'false', EVENTS_TABLE_NAME: TableName, USER_POOL_ID: 'isolated-test' });
delete process.env.AWS_SESSION_TOKEN;
const fixture = ['alice', 'bob', 'carol'].map((id) => ({ Enabled: true, UserStatus: 'CONFIRMED', Attributes: [{ Name: 'sub', Value: id }, { Name: 'email', Value: `${id}@example.test` }, { Name: 'given_name', Value: id[0].toUpperCase() + id.slice(1) }, ...(id === 'carol' ? [{ Name: 'preferred_username', Value: 'carol.winter' }] : [])] }));
const originalCognitoSend = CognitoIdentityProviderClient.prototype.send;
CognitoIdentityProviderClient.prototype.send = async function (command) {
  const prefix = command.input.Filter.includes(' ^= ');
  const [field, value] = command.input.Filter.split(prefix ? ' ^= ' : ' = ');
  return { Users: fixture.filter((user) => user.Attributes.some((attribute) => attribute.Name === field && (prefix ? attribute.Value.toLowerCase().startsWith(JSON.parse(value).toLowerCase()) : attribute.Value === JSON.parse(value)))) };
};
const { handler } = await import('../src/lambda.ts');
const client = new DynamoDBClient({ endpoint: endpoint.href, region: 'us-east-1', credentials: { accessKeyId: nonce, secretAccessKey: nonce } });

async function api(method, path, user, body) {
  const result = await handler({ routeKey: `${method} ${path}`, requestContext: { authorizer: user ? { jwt: { claims: { sub: user, token_use: 'access' } } } : undefined }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: result.statusCode, body: JSON.parse(result.body) };
}
const list = (user) => api('GET', connectionsPath, user);
const search = (user, email) => api('POST', connectionSearchPath, user, { email });
const discover = (user, query) => api('POST', connectionDiscoverPath, user, { query });
const act = (user, targetId, action, revision) => api('POST', connectionsPath, user, { targetId, action, revision });
const connection = (result) => { assert.equal(result.status, 200, JSON.stringify(result.body)); return result.body.connection; };
const status = async (user, other) => (await list(user)).body.connections.find(({ id }) => id === other)?.status;
const noInternalFields = (result) => assert(!/"(?:blockedBy|requesterId|ownerId|peerId|eventKey|email)"/.test(JSON.stringify(result.body)));
const index = (IndexName, key) => ({ IndexName, Projection: { ProjectionType: 'ALL' }, KeySchema: [{ AttributeName: key, KeyType: 'HASH' }, { AttributeName: 'createdAt', KeyType: 'RANGE' }] });

await client.send(new CreateTableCommand({ TableName, BillingMode: 'PAY_PER_REQUEST', KeySchema: [{ AttributeName: 'id', KeyType: 'HASH' }], AttributeDefinitions: ['id', 'eventOwnerId', 'eventKey', 'createdAt'].map(AttributeName => ({ AttributeName, AttributeType: 'S' })), GlobalSecondaryIndexes: [index(eventsOwnerIndex, 'eventOwnerId'), index(membersByEventIndex, 'eventKey')] }));
try {
  assert.equal((await list(undefined)).status, 401);
  assert.equal((await search(undefined, 'alice@example.test')).status, 401);
  assert.equal((await search('alice', 'missing@example.test')).body.connection, null);
  assert.equal((await search('alice', 'alice@example.test')).body.connection, null);
  assert.equal((await search('alice', 'not an email')).status, 400);
  assert.deepEqual(connection(await search('alice', 'bob@example.test')), { id: 'bob', name: 'Bob', status: 'none' });
  assert.deepEqual((await discover('bob', 'Al')).body.connections.map(({ id }) => id), ['alice']);
  assert.equal((await discover('alice', '@carol')).body.connections[0].handle, 'carol.winter');
  assert.equal((await discover('alice', 'c')).status, 400);
  assert.equal((await act('alice', 'alice', 'request')).status, 400);
  assert.equal((await act('alice', 'missing', 'request')).status, 404);

  const requested = connection(await act('alice', 'bob', 'request'));
  assert.equal(requested.status, 'outgoing');
  assert.equal(connection(await act('alice', 'bob', 'request')).revision, requested.revision);
  assert.equal(await status('bob', 'alice'), 'incoming');
  assert.equal(connection(await act('bob', 'alice', 'request')).status, 'incoming');
  assert.equal((await act('alice', 'bob', 'accept', requested.revision)).status, 409);
  assert.deepEqual((await list('carol')).body.connections, []);
  const ignored = connection(await act('bob', 'alice', 'reject', requested.revision));
  assert.equal(ignored.status, 'ignored');
  assert.equal(await status('alice', 'bob'), undefined);
  assert.equal(await status('bob', 'alice'), 'ignored');
  assert.equal(connection(await act('bob', 'alice', 'dismiss', ignored.revision)).status, 'none');

  const again = connection(await act('alice', 'bob', 'request'));
  assert.notEqual(again.revision, requested.revision);
  assert.equal((await act('bob', 'alice', 'accept', requested.revision)).status, 409);
  assert.equal(connection(await act('bob', 'alice', 'accept', again.revision)).status, 'connected');
  assert.equal(await status('alice', 'bob'), 'connected');
  assert.equal(await status('bob', 'alice'), 'connected');
  const blocked = connection(await act('bob', 'alice', 'block'));
  assert.equal(blocked.status, 'blocked');
  assert.equal(await status('alice', 'bob'), undefined);
  assert.equal((await search('alice', 'bob@example.test')).body.connection, null);
  assert.deepEqual((await discover('alice', 'Bob')).body.connections, []);
  assert.equal((await act('alice', 'bob', 'request')).status, 404);
  assert.equal((await act('bob', 'alice', 'request')).status, 409);
  const blockBack = connection(await act('alice', 'bob', 'block'));
  assert.equal(blockBack.status, 'blocked');
  const bobCurrent = connection(await search('bob', 'alice@example.test'));
  assert.equal(connection(await act('bob', 'alice', 'unblock', bobCurrent.revision)).status, 'none');
  assert.equal((await search('bob', 'alice@example.test')).body.connection, null);
  const aliceCurrent = connection(await search('alice', 'bob@example.test'));
  assert.equal(connection(await act('alice', 'bob', 'unblock', aliceCurrent.revision)).status, 'none');
  assert.equal(await status('alice', 'bob'), undefined);
  assert.equal(await status('bob', 'alice'), undefined);

  const simultaneous = await Promise.all([act('alice', 'carol', 'request'), act('carol', 'alice', 'request')]);
  const states = simultaneous.map((item) => connection(item).status).sort();
  assert.deepEqual(states, ['incoming', 'outgoing']);
  const aliceCarol = connection(await search('alice', 'carol@example.test'));
  const carolAlice = connection(await search('carol', 'alice@example.test'));
  const requester = aliceCarol.status === 'outgoing' ? 'alice' : 'carol';
  const receiver = requester === 'alice' ? 'carol' : 'alice';
  assert.equal(connection(await act(requester, receiver, 'cancel', aliceCarol.revision)).status, 'none');
  assert.equal(await status(receiver, requester), undefined);
  const finalRequest = connection(await act('alice', 'carol', 'request'));
  const accepted = connection(await act('carol', 'alice', 'accept', finalRequest.revision));
  assert.equal(connection(await act('alice', 'carol', 'remove', accepted.revision)).status, 'none');
  assert.equal(await status('carol', 'alice'), undefined);
  for (const user of ['alice', 'bob', 'carol']) noInternalFields(await list(user));
  noInternalFields(await search('alice', 'bob@example.test'));
  assert.equal(aliceCarol.revision, carolAlice.revision);
  console.log('Connections integration passed: exact search, incoming/outgoing requests, accept/reject, duplicate and concurrent requests, blocking, unblocking, removal and authorization.');
} finally {
  CognitoIdentityProviderClient.prototype.send = originalCognitoSend;
  await client.send(new DeleteTableCommand({ TableName }));
  client.destroy();
}

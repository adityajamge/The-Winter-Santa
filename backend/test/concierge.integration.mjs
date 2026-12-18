import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { BedrockRuntimeClient } from '@aws-sdk/client-bedrock-runtime';
import { CreateTableCommand, DeleteTableCommand, DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { giftConciergeLimits, giftConciergePath, novaMicroProfileId } from '../src/concierge-contract.ts';

const endpoint = new URL(process.argv[2] ?? 'http://127.0.0.1:8189');
assert.equal(endpoint.href, `http://127.0.0.1:${endpoint.port}/`, 'Use a DynamoDB Local loopback URL with a port.');
const nonce = randomUUID().replaceAll('-', '');
const TableName = `ConciergeTest${nonce}`;
const credentials = { accessKeyId: nonce, secretAccessKey: nonce };
Object.assign(process.env, {
  AWS_REGION: 'ap-south-1', AWS_ACCESS_KEY_ID: credentials.accessKeyId, AWS_SECRET_ACCESS_KEY: credentials.secretAccessKey,
  AWS_ENDPOINT_URL_DYNAMODB: endpoint.href, AWS_ENDPOINT_URL_BEDROCK_RUNTIME: 'http://127.0.0.1:1',
  AWS_IGNORE_CONFIGURED_ENDPOINT_URLS: 'false', EVENTS_TABLE_NAME: TableName, BEDROCK_MODEL_ID: novaMicroProfileId,
});
delete process.env.AWS_SESSION_TOKEN;

// Fake every Bedrock invocation. This test only calls the local DynamoDB endpoint.
const originalSend = BedrockRuntimeClient.prototype.send;
let calls = 0;
let failModel = false;
BedrockRuntimeClient.prototype.send = async function (command) {
  calls++;
  assert.equal(command.input.modelId, novaMicroProfileId);
  assert.equal(command.input.inferenceConfig.maxTokens, giftConciergeLimits.outputTokens);
  await new Promise((resolve) => setTimeout(resolve, 60));
  if (failModel) throw new Error('Simulated Bedrock timeout');
  return { output: { message: { content: [{ text: JSON.stringify([
    { name: 'Desk mat', detail: 'For a gaming setup.', price: 300 },
    { name: 'Desk mat', detail: 'Duplicate.', price: 200 },
    { name: 'Over budget', detail: 'Too expensive.', price: 1000 },
    { name: 'Phone stand', detail: 'Useful at work.', price: 199 },
    { name: 'Invalid price', detail: 'Invalid.', price: -1 },
  ]) }] } } };
};

const { handler } = await import('../src/lambda.ts');
const { db } = await import('../src/exchanges.ts');
const dynamo = new DynamoDBClient({ endpoint: endpoint.href, region: 'ap-south-1', credentials });
const input = { category: 'Gaming', budget: 500, context: 'College friend' };
const globalKey = 'CONCIERGE#TOTAL';
const day = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);

async function api(user, body = input, tokenUse = 'access') {
  const authorizer = user ? { jwt: { claims: { sub: user, token_use: tokenUse } } } : undefined;
  const result = await handler({ routeKey: `POST ${giftConciergePath}`, requestContext: { authorizer }, body: JSON.stringify(body) });
  return { status: result.statusCode, data: JSON.parse(result.body) };
}

const count = async (id) => (await db.send(new GetCommand({ TableName, Key: { id }, ConsistentRead: true }))).Item?.count ?? 0;

await dynamo.send(new CreateTableCommand({
  TableName, BillingMode: 'PAY_PER_REQUEST', KeySchema: [{ AttributeName: 'id', KeyType: 'HASH' }],
  AttributeDefinitions: [{ AttributeName: 'id', AttributeType: 'S' }],
}));
try {
  assert.equal((await api(undefined)).status, 401);
  assert.equal((await api('user-a', input, 'id')).status, 401);
  assert.equal((await api('user-a', { ...input, budget: -5 })).status, 400);
  assert.equal((await api('user-a', { ...input, context: 'x'.repeat(201) })).status, 400);
  assert.equal(calls, 0);

  const initial = await api('user-a');
  assert.equal(initial.status, 200);
  assert.equal(initial.data.source, 'ai');
  assert.deepEqual(initial.data.ideas.map(({ name }) => name), ['Desk mat', 'Phone stand']);
  assert.equal((await api('user-a')).data.source, 'cache');
  assert.equal(calls, 1);
  assert.equal((await api('user-b')).data.source, 'ai', 'Cache belongs to the signed-in user.');
  assert.equal(calls, 2);

  const samePrompt = await Promise.all([api('user-a', { ...input, context: 'Same request' }), api('user-a', { ...input, context: 'Same request' })]);
  assert.equal(samePrompt.filter(({ data }) => data.source === 'ai').length, 1);
  assert.ok(samePrompt.every(({ status }) => status === 200 || status === 409));
  assert.equal(calls, 3);
  assert.equal(await count(`CONCIERGE#DAILY#user-a#${day}`), 2);

  for (let i = 0; i < giftConciergeLimits.perUserPerDay - 2; i++) {
    assert.equal((await api('user-a', { ...input, context: `Request ${i}` })).status, 200);
  }
  assert.equal((await api('user-a', { ...input, context: 'Over daily limit' })).status, 429);
  assert.equal((await api('user-a')).data.source, 'cache', 'Cached ideas remain available after the quota.');
  assert.equal(await count(`CONCIERGE#DAILY#user-a#${day}`), giftConciergeLimits.perUserPerDay);

  failModel = true;
  const beforeFailure = calls;
  assert.equal((await api('user-b', { ...input, context: 'Fails' })).status, 503);
  assert.equal((await api('user-b', { ...input, context: 'Fails' })).status, 409);
  assert.equal(calls, beforeFailure + 1, 'A failed model call is never automatically retried.');
  assert.equal(await count(`CONCIERGE#DAILY#user-b#${day}`), 2);
  failModel = false;

  await db.send(new UpdateCommand({ TableName, Key: { id: globalKey }, UpdateExpression: 'SET #count = :value', ExpressionAttributeNames: { '#count': 'count' }, ExpressionAttributeValues: { ':value': giftConciergeLimits.total - 1 } }));
  const beforeLimit = calls;
  const finalRequests = await Promise.all([api('user-c'), api('user-d')]);
  assert.deepEqual(finalRequests.map(({ status }) => status).sort(), [200, 429]);
  assert.equal(calls, beforeLimit + 1);
  assert.equal(await count(globalKey), giftConciergeLimits.total);
  assert.equal((await api('user-e')).status, 429);
  assert.equal(calls, beforeLimit + 1);
  console.log('Concierge integration passed: authentication, input validation, output filtering, cache isolation, concurrent requests, daily and global quotas, and failed-call accounting. Bedrock calls were mocked.');
} finally {
  BedrockRuntimeClient.prototype.send = originalSend;
  await dynamo.send(new DeleteTableCommand({ TableName }));
  dynamo.destroy();
  db.destroy();
}

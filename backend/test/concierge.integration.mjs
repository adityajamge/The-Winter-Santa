import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { CreateTableCommand, DeleteTableCommand, DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { giftConciergeLimits, giftConciergePath, groqGiftModel } from '../src/concierge-contract.ts';

const endpoint = new URL(process.argv[2] ?? 'http://127.0.0.1:8189');
assert.equal(endpoint.href, `http://127.0.0.1:${endpoint.port}/`, 'Use a DynamoDB Local loopback URL with a port.');
const nonce = randomUUID().replaceAll('-', '');
const TableName = `ConciergeTest${nonce}`;
const credentials = { accessKeyId: nonce, secretAccessKey: nonce };
Object.assign(process.env, {
  AWS_REGION: 'ap-south-1', AWS_ACCESS_KEY_ID: credentials.accessKeyId, AWS_SECRET_ACCESS_KEY: credentials.secretAccessKey,
  AWS_ENDPOINT_URL_DYNAMODB: endpoint.href,
  AWS_IGNORE_CONFIGURED_ENDPOINT_URLS: 'false', EVENTS_TABLE_NAME: TableName, GROQ_API_KEY: 'test-secret-not-a-real-groq-key',
});
delete process.env.AWS_SESSION_TOKEN;

// Fake every Groq request. This test only calls the local DynamoDB endpoint.
const originalFetch = globalThis.fetch;
let calls = 0;
let failModel = false;
let providerLimited = false;
globalThis.fetch = async function (url, options) {
  assert.equal(url, 'https://api.groq.com/openai/v1/chat/completions');
  calls++;
  const request = JSON.parse(options.body);
  assert.equal(options.method, 'POST');
  assert.equal(options.headers.authorization, 'Bearer test-secret-not-a-real-groq-key');
  assert.equal(request.model, groqGiftModel);
  assert.equal(request.max_completion_tokens, giftConciergeLimits.outputTokens);
  assert.equal(request.response_format.json_schema.strict, true);
  assert.equal(request.reasoning_effort, 'low');
  await new Promise((resolve) => setTimeout(resolve, 60));
  if (failModel) throw new Error('Simulated Groq timeout');
  if (providerLimited) return new Response('{}', { status: 429 });
  return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ ideas: [
    { name: 'Desk mat', detail: 'For a gaming setup.', price: 300 },
    { name: 'Desk mat', detail: 'Duplicate.', price: 200 },
    { name: 'Over budget', detail: 'Too expensive.', price: 1000 },
    { name: 'Phone stand', detail: 'Useful at work.', price: 199 },
    { name: 'Invalid price', detail: 'Invalid.', price: -1 },
  ] }) } }] }), { status: 200 });
};

const { handler } = await import('../src/lambda.ts');
const { db } = await import('../src/exchanges.ts');
const dynamo = new DynamoDBClient({ endpoint: endpoint.href, region: 'ap-south-1', credentials });
const input = { category: 'Gaming', budget: 500, context: 'College friend' };
const globalKey = 'CONCIERGE#TOTAL';
const originalNow = Date.now;
let clock = originalNow();
Date.now = () => clock;
const nextMinute = () => { clock += 60_000; };
const day = new Date(clock + 330 * 60_000).toISOString().slice(0, 10);
const globalDayKey = `CONCIERGE#GROQ#DAY#${day}`;
const minuteKey = () => `CONCIERGE#GROQ#MINUTE#${Math.floor(clock / 60_000)}`;

async function api(user, body = input, tokenUse = 'access') {
  const authorizer = user ? { jwt: { claims: { sub: user, token_use: tokenUse } } } : undefined;
  const result = await handler({ routeKey: `POST ${giftConciergePath}`, requestContext: { authorizer }, body: JSON.stringify(body) });
  return { status: result.statusCode, data: JSON.parse(result.body) };
}

const count = async (id) => (await db.send(new GetCommand({ TableName, Key: { id }, ConsistentRead: true }))).Item?.count ?? 0;
const setCount = (id, value) => db.send(new UpdateCommand({ TableName, Key: { id }, UpdateExpression: 'SET #count = :value', ExpressionAttributeNames: { '#count': 'count' }, ExpressionAttributeValues: { ':value': value } }));

await dynamo.send(new CreateTableCommand({
  TableName, BillingMode: 'PAY_PER_REQUEST', KeySchema: [{ AttributeName: 'id', KeyType: 'HASH' }],
  AttributeDefinitions: [{ AttributeName: 'id', AttributeType: 'S' }],
}));
try {
  assert.equal((await api(undefined)).status, 401);
  assert.equal((await api('user-a', input, 'id')).status, 401);
  assert.equal((await api('user-a', { ...input, budget: -5 })).status, 400);
  assert.equal((await api('user-a', { ...input, context: 'x'.repeat(201) })).status, 400);
  delete process.env.GROQ_API_KEY;
  assert.equal((await api('user-a')).status, 503);
  assert.equal(await count(globalKey), 0, 'Missing provider configuration does not reserve usage.');
  process.env.GROQ_API_KEY = 'test-secret-not-a-real-groq-key';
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
    nextMinute();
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

  nextMinute();
  providerLimited = true;
  const beforeProviderLimit = calls;
  assert.equal((await api('user-b', { ...input, context: 'Groq rate limit' })).status, 429);
  assert.equal(calls, beforeProviderLimit + 1, 'The provider rate limit is not retried.');
  providerLimited = false;

  nextMinute();
  await setCount(minuteKey(), giftConciergeLimits.globalPerMinute - 1);
  const beforeMinute = calls;
  const minuteRequests = await Promise.all([api('minute-a'), api('minute-b')]);
  assert.deepEqual(minuteRequests.map(({ status }) => status).sort(), [200, 429]);
  assert.equal(calls, beforeMinute + 1);
  assert.equal(await count(minuteKey()), giftConciergeLimits.globalPerMinute);

  nextMinute();
  await setCount(globalDayKey, giftConciergeLimits.globalPerDay - 1);
  const beforeDay = calls;
  const dayRequests = await Promise.all([api('day-a'), api('day-b')]);
  assert.deepEqual(dayRequests.map(({ status }) => status).sort(), [200, 429]);
  assert.equal(calls, beforeDay + 1);
  assert.equal(await count(globalDayKey), giftConciergeLimits.globalPerDay);

  nextMinute();
  await setCount(globalDayKey, 0);
  await setCount(globalKey, giftConciergeLimits.total - 1);
  const beforeLimit = calls;
  const finalRequests = await Promise.all([api('user-c'), api('user-d')]);
  assert.deepEqual(finalRequests.map(({ status }) => status).sort(), [200, 429]);
  assert.equal(calls, beforeLimit + 1);
  assert.equal(await count(globalKey), giftConciergeLimits.total);
  assert.equal((await api('user-e')).status, 429);
  assert.equal(calls, beforeLimit + 1);
  console.log('Concierge integration passed: authentication, secret configuration, structured output, cache isolation, concurrent requests, user and project quotas, provider rate limits, and failed-call accounting. Groq calls were mocked.');
} finally {
  globalThis.fetch = originalFetch;
  Date.now = originalNow;
  await dynamo.send(new DeleteTableCommand({ TableName }));
  dynamo.destroy();
  db.destroy();
}

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { CreateTableCommand, DeleteTableCommand, DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { CognitoIdentityProviderClient } from '@aws-sdk/client-cognito-identity-provider';
import { connectionsPath } from '../src/connections-contract.ts';
import { messageInvitePath, messageInvitesPath, messagesPath, messageThreadPath } from '../src/direct-messages-contract.ts';
import { eventDetailsPath, eventLifecyclePath, eventsOwnerIndex, eventsPath, membersByEventIndex } from '../src/exchanges-contract.ts';

const endpoint = new URL(process.argv[2] ?? 'http://127.0.0.1:8189');
assert.equal(endpoint.href, `http://127.0.0.1:${endpoint.port}/`, 'Use an isolated DynamoDB Local loopback URL.');
const nonce = randomUUID().replaceAll('-', '');
const TableName = `FriendInviteTest${nonce}`;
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

async function call(method, path, user, { body, pathParameters } = {}) {
  const result = await handler({
    routeKey: `${method} ${path}`, pathParameters,
    requestContext: { authorizer: user ? { jwt: { claims: { sub: user, token_use: 'access' } } } : undefined },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: result.statusCode, body: JSON.parse(result.body) };
}
const createEvent = async (name) => (await call('POST', eventsPath, 'alice', { body: { requestId: randomUUID(), name, budget: 800, drawDate: '2030-12-24' } })).body.event.id;
const lifecycle = (eventId, action) => call('POST', eventLifecyclePath, 'alice', { body: { action }, pathParameters: { eventId } });
const invite = (user, friendId, eventId) => call('POST', messageInvitesPath, user, { body: { eventId }, pathParameters: { friendId } });
const respond = (user, friendId, inviteId, action) => call('POST', messageInvitePath, user, { body: { action }, pathParameters: { friendId, inviteId } });
const thread = async (user, friendId) => (await call('GET', messageThreadPath, user, { pathParameters: { friendId } })).body.thread;
const lastInvite = async (user, friendId) => (await thread(user, friendId)).messages.filter((message) => message.invite).at(-1);
const participants = async (eventId) => (await call('GET', eventDetailsPath, 'alice', { pathParameters: { eventId } })).body.event.participants;
const connect = async (first, second) => {
  const requested = (await call('POST', connectionsPath, first, { body: { targetId: second, action: 'request' } })).body.connection;
  await call('POST', connectionsPath, second, { body: { targetId: first, action: 'accept', revision: requested.revision } });
};
const index = (IndexName, key) => ({ IndexName, Projection: { ProjectionType: 'ALL' }, KeySchema: [{ AttributeName: key, KeyType: 'HASH' }, { AttributeName: 'createdAt', KeyType: 'RANGE' }] });

await client.send(new CreateTableCommand({ TableName, BillingMode: 'PAY_PER_REQUEST', KeySchema: [{ AttributeName: 'id', KeyType: 'HASH' }], AttributeDefinitions: ['id', 'eventOwnerId', 'eventKey', 'createdAt'].map((AttributeName) => ({ AttributeName, AttributeType: 'S' })), GlobalSecondaryIndexes: [index(eventsOwnerIndex, 'eventOwnerId'), index(membersByEventIndex, 'eventKey')] }));
try {
  await connect('alice', 'bob');
  await connect('alice', 'carol');
  const eventId = await createEvent('Cabin weekend');

  // Authentication, validation and who may invite whom.
  assert.equal((await invite(undefined, 'bob', eventId)).status, 401);
  assert.equal((await invite('alice', 'bob', 'not-an-event')).status, 400);
  assert.equal((await invite('alice', 'dave', eventId)).status, 404, 'Only friends can be invited.');
  assert.equal((await invite('alice', 'bob', randomUUID())).status, 404, 'Unknown events cannot be used.');
  assert.equal((await invite('bob', 'alice', eventId)).status, 404, 'Only the organizer can invite to an event.');
  assert.equal((await invite('alice', 'alice', eventId)).status, 404);

  // The organizer sends an invitation into the chat.
  const sent = await invite('alice', 'bob', eventId);
  assert.equal(sent.status, 201, JSON.stringify(sent.body));
  assert.equal(sent.body.message.text, 'Event invitation: Cabin weekend');
  assert.deepEqual({ ...sent.body.message.invite, id: undefined, eventId: undefined }, { id: undefined, eventName: 'Cabin weekend', budget: 800, drawDate: '2030-12-24', status: 'pending', canRespond: false, eventId: undefined });
  assert.equal(sent.body.message.invite.eventId, eventId, 'The organizer can open their own event.');
  assert.equal((await invite('alice', 'bob', eventId)).status, 409, 'A pending invitation is not duplicated.');
  assert.equal((await thread('alice', 'bob')).messages.length, 1);

  // The friend sees it as a message with actions, and it is unread.
  const bobConversation = (await call('GET', messagesPath, 'bob')).body.conversations.find(({ friendId }) => friendId === 'alice');
  assert.equal(bobConversation.unread, 1);
  assert.equal(bobConversation.lastMessage.text, 'Event invitation: Cabin weekend');
  const received = (await lastInvite('bob', 'alice')).invite;
  assert.equal(received.status, 'pending');
  assert.equal(received.canRespond, true);
  assert.equal(received.eventId, undefined, 'The event is not opened before accepting.');
  const inviteId = received.id;

  // Only the invited friend can answer, with a valid action.
  assert.equal((await respond('bob', 'alice', inviteId, 'maybe')).status, 400);
  assert.equal((await respond('alice', 'bob', inviteId, 'accept')).status, 404, 'The sender cannot answer for the friend.');
  assert.equal((await respond('carol', 'alice', inviteId, 'accept')).status, 404, 'Someone else cannot use the invitation.');
  assert.equal((await respond('bob', 'carol', inviteId, 'accept')).status, 404, 'The invitation must come from that friend.');
  assert.equal((await respond('bob', 'alice', randomUUID(), 'accept')).status, 404);
  assert.equal(await participants(eventId), 1);

  // Accepting joins the event once, even for simultaneous taps.
  const answers = await Promise.all([respond('bob', 'alice', inviteId, 'accept'), respond('bob', 'alice', inviteId, 'accept')]);
  for (const answer of answers) { assert.equal(answer.status, 200, JSON.stringify(answer.body)); assert.equal(answer.body.invite.status, 'accepted'); }
  assert.equal(await participants(eventId), 2);
  const accepted = (await lastInvite('bob', 'alice')).invite;
  assert.equal(accepted.canRespond, false);
  assert.match(accepted.eventId, /^[\w-]{43}$/);
  assert.equal((await call('GET', eventDetailsPath, 'bob', { pathParameters: { eventId: accepted.eventId } })).status, 200, 'The new member can open the event.');
  assert.equal((await lastInvite('alice', 'bob')).invite.status, 'accepted', 'The organizer sees the answer.');
  assert.equal((await respond('bob', 'alice', inviteId, 'decline')).status, 409, 'An answer cannot be changed.');
  assert.equal((await respond('bob', 'alice', inviteId, 'accept')).status, 200);
  assert.equal((await invite('alice', 'bob', eventId)).status, 409, 'Members are not invited again.');

  // Declining frees the friend to be invited again.
  const carolInvite = (await invite('alice', 'carol', eventId)).body.message.invite;
  assert.equal((await respond('carol', 'alice', carolInvite.id, 'decline')).body.invite.status, 'declined');
  assert.equal(await participants(eventId), 2);
  assert.equal((await lastInvite('alice', 'carol')).invite.status, 'declined');
  const again = await invite('alice', 'carol', eventId);
  assert.equal(again.status, 201);
  assert.equal((await respond('carol', 'alice', again.body.message.invite.id, 'accept')).body.invite.status, 'accepted');
  assert.equal(await participants(eventId), 3);

  // Closed registration blocks new invitations and answers, and reopening restores them.
  const second = await createEvent('Office party');
  const waiting = (await invite('alice', 'bob', second)).body.message.invite;
  await lifecycle(second, 'close-registration');
  assert.equal((await invite('alice', 'carol', second)).status, 409);
  assert.equal((await lastInvite('bob', 'alice')).invite.status, 'unavailable');
  assert.equal((await respond('bob', 'alice', waiting.id, 'accept')).status, 409);
  assert.equal(await participants(second), 1);
  await lifecycle(second, 'reopen-registration');
  assert.equal((await lastInvite('bob', 'alice')).invite.status, 'pending');
  assert.equal((await respond('bob', 'alice', waiting.id, 'accept')).body.invite.status, 'accepted');
  assert.equal(await participants(second), 2);

  // Joining another way settles the invitation without counting the person twice.
  const third = await createEvent('Book club');
  const viaLink = (await invite('alice', 'carol', third)).body.message.invite;
  const token = (await call('POST', `${eventsPath}/{eventId}/invitation`, 'alice', { pathParameters: { eventId: third } })).body.invitation.token;
  assert.equal((await call('POST', '/api/invitations/join', 'carol', { body: { token } })).status, 200);
  assert.equal((await respond('carol', 'alice', viaLink.id, 'accept')).body.invite.status, 'accepted');
  assert.equal(await participants(third), 2);

  // Ending the friendship ends the invitation's use.
  const fourth = await createEvent('Game night');
  const stale = (await invite('alice', 'bob', fourth)).body.message.invite;
  const link = (await call('GET', connectionsPath, 'alice')).body.connections.find(({ id }) => id === 'bob');
  assert.equal((await call('POST', connectionsPath, 'alice', { body: { targetId: 'bob', action: 'remove', revision: link.revision } })).status, 200);
  assert.equal((await respond('bob', 'alice', stale.id, 'accept')).status, 404);
  assert.equal((await invite('alice', 'bob', fourth)).status, 404);
  assert.equal(await participants(fourth), 1);

  // Responses expose no internal identifiers.
  const serialized = JSON.stringify([await thread('bob', 'alice').catch(() => null), await thread('carol', 'alice'), sent.body, accepted]);
  assert(!/"(?:eventKey|senderId|recipientId|inviteId|publicEventId|state)"/.test(serialized), serialized.slice(0, 400));
  console.log('Friend invites integration passed: permissions, duplicate guard, accept/decline, atomic join, concurrency, closed registration, other join paths and unfriending.');
} finally {
  CognitoIdentityProviderClient.prototype.send = originalCognitoSend;
  await client.send(new DeleteTableCommand({ TableName }));
  client.destroy();
}

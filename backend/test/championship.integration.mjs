import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { CreateTableCommand, DeleteTableCommand, DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { CognitoIdentityProviderClient } from '@aws-sdk/client-cognito-identity-provider';
import {
  championshipGames,
  championshipPath,
  championshipRoomsPath,
  championshipRoomPath,
} from '../src/championship-contract.ts';
import {
  eventDetailsPath,
  eventDrawPath,
  eventDropoutRequestPath,
  eventDropoutsPath,
  eventInvitationPath,
  eventLifecyclePath,
  eventMembershipPath,
  eventParticipantsPath,
  eventsOwnerIndex,
  eventsPath,
  invitationJoinPath,
  membersByEventIndex,
} from '../src/exchanges-contract.ts';

const endpoint = new URL(process.argv[2] ?? 'http://127.0.0.1:8189');
assert.equal(endpoint.href, `http://127.0.0.1:${endpoint.port}/`);
const nonce = randomUUID().replaceAll('-', '');
const TableName = `ChampionshipTest${nonce}`;
Object.assign(process.env, {
  AWS_REGION: 'us-east-1',
  AWS_ACCESS_KEY_ID: nonce,
  AWS_SECRET_ACCESS_KEY: nonce,
  AWS_ENDPOINT_URL_DYNAMODB: endpoint.href,
  AWS_ENDPOINT_URL: endpoint.href,
  AWS_IGNORE_CONFIGURED_ENDPOINT_URLS: 'false',
  AWS_EC2_METADATA_DISABLED: 'true',
  EVENTS_TABLE_NAME: TableName,
  USER_POOL_ID: 'isolated-test',
});
for (const name of [
  'AWS_PROFILE',
  'AWS_DEFAULT_PROFILE',
  'AWS_SESSION_TOKEN',
  'AWS_WEB_IDENTITY_TOKEN_FILE',
  'AWS_ROLE_ARN',
])
  delete process.env[name];
const original = CognitoIdentityProviderClient.prototype.send;
CognitoIdentityProviderClient.prototype.send = async function (command) {
  const id = JSON.parse(command.input.Filter.slice('sub = '.length));
  return {
    Users: [
      {
        Attributes: [
          { Name: 'sub', Value: id },
          { Name: 'given_name', Value: id },
        ],
      },
    ],
  };
};
const { handler } = await import('../src/lambda.ts');
const { configureChampionshipPublisher } = await import('../src/championship-realtime.ts');
const { installChampionshipDemoGames } = await import('./championship-fixture.mjs');
const published = [];
configureChampionshipPublisher((event) => published.push(event), true);
const client = new DynamoDBClient({
  endpoint: endpoint.href,
  region: 'us-east-1',
  credentials: { accessKeyId: nonce, secretAccessKey: nonce },
});
const index = (IndexName, key) => ({
  IndexName,
  Projection: { ProjectionType: 'ALL' },
  KeySchema: [
    { AttributeName: key, KeyType: 'HASH' },
    { AttributeName: 'createdAt', KeyType: 'RANGE' },
  ],
});

async function api(method, path, user, { eventId, roomId, body } = {}) {
  const result = await handler({
    routeKey: `${method} ${path}`,
    pathParameters: { eventId, roomId },
    body: body === undefined ? undefined : JSON.stringify(body),
    requestContext: { authorizer: user ? { jwt: { claims: { sub: user, token_use: 'access' } } } : undefined },
  });
  const data = JSON.parse(result.body);
  assert(!JSON.stringify(data).includes('local-engine-private-fixture'), 'Private round implementation data escaped.');
  return { status: result.statusCode, data };
}
const expect = (result, status = 200) => {
  assert.equal(result.status, status, JSON.stringify(result.data));
  return result.data;
};
const owner = 'organizer';
async function createEvent(name, people) {
  const event = expect(
    await api('POST', eventsPath, owner, {
      body: { name, requestId: randomUUID(), budget: 500, drawDate: '2030-12-24' },
    }),
    201,
  ).event;
  const invite = expect(await api('POST', eventInvitationPath, owner, { eventId: event.id })).invitation.token;
  const ids = new Map([[owner, event.id]]);
  for (const person of people)
    ids.set(person, expect(await api('POST', invitationJoinPath, person, { body: { token: invite } })).eventId);
  return { ownerId: event.id, ids };
}
let fixture;
const champ = async (user = owner) =>
  expect(await api('GET', championshipPath, user, { eventId: fixture.ids.get(user) })).championship;
const change = async (user, action, body = {}, expected = 200) => {
  const current = await champ(user);
  return expect(
    await api('POST', championshipPath, user, {
      eventId: fixture.ids.get(user),
      body: { action, revision: current?.revision, ...body },
    }),
    expected,
  ).championship;
};
const room = async (user, id) =>
  expect(await api('GET', championshipRoomPath, user, { eventId: fixture.ids.get(user), roomId: id })).room;
const roomAction = async (user, id, action, body = {}, expected = 200) => {
  const current = await room(user, id);
  return expect(
    await api('POST', championshipRoomPath, user, {
      eventId: fixture.ids.get(user),
      roomId: id,
      body: { action, revision: current.revision, ...body },
    }),
    expected,
  ).room;
};
async function createRoom(game, mode) {
  return expect(
    await api('POST', championshipRoomsPath, owner, {
      eventId: fixture.ownerId,
      body: { game, mode, requestId: randomUUID(), revision: (await champ()).revision },
    }),
  ).room.id;
}
async function readyRoom(id, players) {
  for (const user of players) {
    await roomAction(user, id, 'join');
    await roomAction(user, id, 'ready', { ready: true });
  }
}
async function expireRound(id, players, checkDuplicate) {
  const current = await room(owner, id);
  const submissions = players.map((user) => ({
    user,
    body: { action: 'submit', roundVersion: current.roundVersion, requestId: randomUUID(), input: 'confirm' },
  }));
  const results = await Promise.all(
    submissions.map(({ user, body }) =>
      api('POST', championshipRoomPath, user, { eventId: fixture.ids.get(user), roomId: id, body }),
    ),
  );
  results.forEach((result) => expect(result));
  if (checkDuplicate) {
    const { user, body } = submissions[0];
    expect(await api('POST', championshipRoomPath, user, { eventId: fixture.ids.get(user), roomId: id, body }));
    expect(
      await api('POST', championshipRoomPath, user, {
        eventId: fixture.ids.get(user),
        roomId: id,
        body: { ...body, input: 'wrong' },
      }),
      409,
    );
    expect(
      await api('POST', championshipRoomPath, user, {
        eventId: fixture.ids.get(user),
        roomId: id,
        body: { ...body, requestId: randomUUID() },
      }),
      409,
    );
  }
  await delay(Math.max(0, current.round.endsAt - Date.now() + 30));
  if (checkDuplicate)
    expect(
      await api('POST', championshipRoomPath, 'bob', {
        eventId: fixture.ids.get('bob'),
        roomId: id,
        body: { action: 'submit', roundVersion: current.roundVersion, requestId: randomUUID(), input: 'confirm' },
      }),
      409,
    );
  const prior = await room(owner, id);
  const advances = await Promise.all(
    [owner, 'alice'].map((user) =>
      api('POST', championshipRoomPath, user, {
        eventId: fixture.ids.get(user),
        roomId: id,
        body: { action: 'advance', revision: prior.revision },
      }),
    ),
  );
  assert.equal(advances.filter((item) => item.status === 200).length, 1);
  assert.equal(advances.filter((item) => item.status === 409).length, 1);
}
async function configure() {
  await change(owner, 'create');
  await change(owner, 'configure', {
    rules: 'Free entry. Five games, 100 points each.',
    prize: { name: 'Winter gift', description: 'Physical gift' },
    schedule: {},
  });
  await change(owner, 'open');
}
await client.send(
  new CreateTableCommand({
    TableName,
    BillingMode: 'PAY_PER_REQUEST',
    KeySchema: [{ AttributeName: 'id', KeyType: 'HASH' }],
    AttributeDefinitions: ['id', 'eventOwnerId', 'eventKey', 'createdAt'].map((AttributeName) => ({
      AttributeName,
      AttributeType: 'S',
    })),
    GlobalSecondaryIndexes: [index(eventsOwnerIndex, 'eventOwnerId'), index(membersByEventIndex, 'eventKey')],
  }),
);
try {
  fixture = await createEvent('Championship fixture', [
    'alice',
    'bob',
    ...Array.from({ length: 10 }, (_, i) => `extra${i}`),
  ]);
  expect(await api('GET', championshipPath, undefined, { eventId: fixture.ownerId }), 401);
  expect(await api('GET', championshipPath, 'outsider', { eventId: fixture.ownerId }), 404);
  expect(
    await api('POST', championshipPath, 'alice', { eventId: fixture.ids.get('alice'), body: { action: 'create' } }),
    403,
  );
  await configure();
  assert.equal((await champ('alice')).channel, (await champ()).channel);
  assert.equal((await champ()).games.filter((game) => game.availability === 'upcoming').length, 5);
  await change(owner, 'close', {}, 409);
  const all = [...fixture.ids.keys()];
  for (const user of all.slice(0, 11)) await change(user, 'enroll');
  const revision = (await champ()).revision;
  const enrollmentRace = await Promise.all(
    all
      .slice(11, 13)
      .map((user) =>
        api('POST', championshipPath, user, { eventId: fixture.ids.get(user), body: { action: 'enroll', revision } }),
      ),
  );
  assert.equal(enrollmentRace.filter((result) => result.status === 200).length, 1);
  assert.equal(enrollmentRace.filter((result) => result.status === 409).length, 1);
  assert.equal((await champ()).players.length, 12);
  const spare = (await champ()).players.filter((player) => ![owner, 'alice', 'bob'].includes(player.id));
  for (const player of spare) await change(player.id, 'withdraw');
  assert.equal((await champ()).players.length, 3);
  const demoId = randomUUID();
  await change(owner, 'simulate-contribution', { requestId: demoId, contributorId: 'alice', amount: 500 });
  await change(owner, 'confirm-contribution', { requestId: demoId });
  assert.equal((await champ()).simulatedContributions[0].confirmed, true);
  assert.equal((await champ('alice')).simulatedContributions, undefined);
  await change(owner, 'close');
  const practice = await createRoom('trivia', 'practice');
  await readyRoom(practice, [owner, 'alice', 'bob']);
  await change(owner, 'open');
  await change('alice', 'withdraw');
  await change('alice', 'enroll');
  await change(owner, 'close');
  assert.equal(
    (await room('alice', practice)).isJoined,
    false,
    'A fresh enrollment must not inherit stale lobby readiness.',
  );
  await roomAction('alice', practice, 'join');
  await roomAction('alice', practice, 'ready', { ready: true });
  await roomAction(owner, practice, 'start', {}, 409);
  assert.equal((await champ()).rosterLocked, false);
  installChampionshipDemoGames(800);
  await roomAction(owner, practice, 'start');
  await expireRound(practice, [owner, 'alice'], true);
  await roomAction(owner, practice, 'next-round');
  await expireRound(practice, [owner, 'alice']);
  assert.equal((await room(owner, practice)).status, 'COMPLETED');
  assert.equal(
    (await champ()).leaderboard.every((row) => row.total === 0),
    true,
  );
  assert.equal((await champ()).rosterLocked, false);
  await change(owner, 'configure', {
    rules: 'Free entry. Five games, 100 points each.',
    prize: { name: 'Winter gift', description: 'Physical gift' },
    schedule: { trivia: '2099-12-25T12:00:00.000Z' },
  });
  const scheduledId = await createRoom('trivia', 'official');
  await readyRoom(scheduledId, [owner, 'alice', 'bob']);
  await roomAction(owner, scheduledId, 'start', {}, 409);
  await change(owner, 'configure', {
    rules: 'Free entry. Five games, 100 points each.',
    prize: { name: 'Winter gift', description: 'Physical gift' },
    schedule: {},
  });
  for (const game of championshipGames) {
    const id = await createRoom(game, 'official');
    await readyRoom(id, [owner, 'alice', 'bob']);
    await roomAction('alice', id, 'start', {}, 403);
    await roomAction(owner, id, 'start');
    assert.equal((await champ()).rosterLocked, true);
    await change(all[12], 'enroll', {}, 409);
    expect(await api('GET', championshipRoomPath, all[12], { eventId: fixture.ids.get(all[12]), roomId: id }), 404);
    const snapshot = await room('alice', id);
    assert.equal(snapshot.round.version, 1);
    await expireRound(id, [owner, 'alice'], game === 'trivia');
    await roomAction(owner, id, 'next-round');
    await expireRound(id, [owner]);
    assert.equal((await room(owner, id)).status, 'COMPLETED');
    assert.equal(await createRoom(game, 'official'), id);
  }
  const final = await champ();
  assert.equal(final.status, 'FINISHED');
  assert.equal(final.leaderboard[0].total, 500);
  assert.equal(final.leaderboard[1].total, 250);
  assert.equal((await change(owner, 'declare')).champion, owner);
  assert.equal(
    expect(await api('GET', eventDetailsPath, 'alice', { eventId: fixture.ids.get('alice') })).event.championshipNotice
      .status,
    'CHAMPION_DECLARED',
  );
  assert(
    published.some(
      (message) => message.type === 'GAME_COMPLETED' && message.roomRevision > 0 && message.roundVersion === 2,
    ),
  );
  assert(!JSON.stringify(published).includes('local-engine-private-fixture'));

  fixture = await createEvent('Championship dropout fixture', ['alice', 'bob', 'carol']);
  await configure();
  for (const player of fixture.ids.keys()) await change(player, 'enroll');
  await change(owner, 'close');
  expect(
    await api('POST', eventLifecyclePath, owner, { eventId: fixture.ownerId, body: { action: 'close-registration' } }),
  );
  expect(await api('POST', eventDrawPath, owner, { eventId: fixture.ownerId }));
  const dropoutRoom = await createRoom('trivia', 'official');
  await readyRoom(dropoutRoom, [...fixture.ids.keys()]);
  await roomAction(owner, dropoutRoom, 'start');
  const request = expect(
    await api('POST', eventDropoutRequestPath, 'carol', { eventId: fixture.ids.get('carol') }),
  ).request;
  const roster = expect(await api('GET', eventParticipantsPath, owner, { eventId: fixture.ownerId })).roster;
  expect(
    await api('POST', eventDropoutsPath, owner, {
      eventId: fixture.ownerId,
      body: {
        action: 'approve',
        participantId: 'carol',
        requestId: request.id,
        membershipVersion: roster.participants.find((player) => player.id === 'carol').version,
        assignmentVersion: roster.assignmentVersion,
      },
    }),
  );
  assert.equal((await champ()).players.find((player) => player.id === 'carol').withdrawn, true);
  expect(
    await api('GET', championshipRoomPath, 'carol', { eventId: fixture.ids.get('carol'), roomId: dropoutRoom }),
    404,
  );
  assert.equal((await room(owner, dropoutRoom)).players.find((player) => player.id === 'carol').withdrawn, true);
  await change('bob', 'withdraw');
  assert.equal((await champ()).status, 'CANCELLED');
  expect(await api('POST', eventLifecyclePath, owner, { eventId: fixture.ownerId, body: { action: 'complete' } }));

  fixture = await createEvent('Championship event cancellation', ['alice', 'bob']);
  await configure();
  await change(owner, 'enroll');
  await change('alice', 'enroll');
  await change('bob', 'enroll');
  const participant = expect(
    await api('GET', eventParticipantsPath, 'bob', { eventId: fixture.ids.get('bob') }),
  ).roster.participants.find((item) => item.isYou);
  expect(
    await api('DELETE', eventMembershipPath, 'bob', {
      eventId: fixture.ids.get('bob'),
      body: { version: participant.version },
    }),
  );
  assert.equal((await champ()).players.length, 2);
  expect(await api('POST', eventLifecyclePath, owner, { eventId: fixture.ownerId, body: { action: 'cancel' } }));
  assert.equal((await champ()).status, 'CANCELLED');
  console.log(
    'Championship integration passed: authorization, roster bounds, enrollment lock, schedule, practice isolation, concurrent submissions and transitions, scoring and prize winner, notifications, dropout and cancellation.',
  );
} finally {
  CognitoIdentityProviderClient.prototype.send = original;
  await client.send(new DeleteTableCommand({ TableName }));
  client.destroy();
}

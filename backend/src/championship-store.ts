import { GetCommand } from '@aws-sdk/lib-dynamodb';
import {
  championshipGames,
  championshipLimits,
  type ChampionshipGame,
  type ChampionshipPlayer,
  type ChampionshipPrize,
  type ChampionshipStatus,
  type ChampionshipStanding,
  type RoomMode,
} from './championship-contract.ts';
import {
  db,
  memberEventId,
  membershipCondition,
  tableName,
  type ExchangeRecord,
  type MembershipRecord,
  type Transaction,
} from './exchanges.ts';
import { publishChampionshipEvent } from './championship-realtime.ts';

export type Slot = {
  game: ChampionshipGame;
  scheduledAt?: string;
  officialRoom?: string;
  practiceRoom?: string;
  completed: boolean;
};
export type StoredChampionshipPlayer = ChampionshipPlayer & { enrollmentId: string };
export type ChampionshipRecord = {
  id: string;
  eventKey: string;
  revision: number;
  status: ChampionshipStatus;
  locked: boolean;
  rules: string;
  players: StoredChampionshipPlayer[];
  games: Slot[];
  prize?: ChampionshipPrize;
  champion?: string;
  contributions?: { id: string; contributorId: string; contributorName: string; amount: number; confirmed: boolean }[];
  standings: ChampionshipStanding[];
  updatedAt: string;
  activeOfficialRoom?: string | null;
};
export const championshipKey = (record: Pick<ExchangeRecord, 'id'>) => `CHAMP#${memberEventId(record)}`;
export const playerKey = (event: ExchangeRecord, userId: string) => `CHAMP_PLAYER#${memberEventId(event)}#${userId}`;
export const prizeKey = (event: ExchangeRecord) => `CHAMP_PRIZE#${memberEventId(event)}`;
export const boardKey = (event: ExchangeRecord) => `CHAMP_BOARD#${memberEventId(event)}`;
export const scoreKey = (event: ExchangeRecord, game: ChampionshipGame, userId: string) =>
  `CHAMP_SCORE#${memberEventId(event)}#${game}#${userId}`;
export const contributionKey = (event: ExchangeRecord, id: string) =>
  `CHAMP_CONTRIBUTION#${memberEventId(event)}#${id}`;
export const roomKey = (event: ExchangeRecord, id: string) => `CHAMP_ROOM#${memberEventId(event)}#${id}`;
export const roundKey = (room: { id: string }, version: number) => `CHAMP_ROUND#${room.id}#${version}`;
export const answerKey = (room: { id: string }, version: number, userId: string, requestId: string) =>
  `CHAMP_ANSWER#${room.id}#${version}#${userId}#${requestId}`;
export function championshipAudit(
  event: ExchangeRecord,
  version: string,
  action: string,
  actor: string,
): Transaction[number] {
  return {
    Put: {
      TableName: tableName(),
      Item: {
        id: `CHAMP_AUDIT#${memberEventId(event)}#${version}`,
        eventKey: event.id,
        action,
        actor,
        occurredAt: new Date().toISOString(),
      },
      ConditionExpression: 'attribute_not_exists(id)',
    },
  };
}

export async function readChampItem<T>(id: string): Promise<T | undefined> {
  return (await db.send(new GetCommand({ TableName: tableName(), Key: { id }, ConsistentRead: true }))).Item as
    T | undefined;
}
export const readChampionship = (event: Pick<ExchangeRecord, 'id'>) =>
  readChampItem<ChampionshipRecord>(championshipKey(event));
export const enrolledPlayers = (champ: ChampionshipRecord) => champ.players.filter((player) => !player.withdrawn);
export const isEnrolled = (champ: ChampionshipRecord, userId: string) =>
  champ.players.some((player) => player.id === userId && !player.withdrawn);
export const roomSlot = (mode: RoomMode) => (mode === 'official' ? 'officialRoom' : 'practiceRoom');
export const newSlots = () => championshipGames.map((game) => ({ game, completed: false }));
export function nextChampionship(record: ChampionshipRecord, patch: Partial<ChampionshipRecord>): ChampionshipRecord {
  return { ...record, ...patch, revision: record.revision + 1, updatedAt: new Date().toISOString() };
}
export function putVersioned(
  item: { id: string; revision: number },
  previous?: { revision: number },
): Transaction[number] {
  return {
    Put: {
      TableName: tableName(),
      Item: item,
      ConditionExpression: previous ? 'revision = :revision' : 'attribute_not_exists(id)',
      ...(previous && { ExpressionAttributeValues: { ':revision': previous.revision } }),
    },
  };
}
export function champCondition(record: ChampionshipRecord): Transaction[number] {
  return {
    ConditionCheck: {
      TableName: tableName(),
      Key: { id: record.id },
      ConditionExpression: 'revision = :revision',
      ExpressionAttributeValues: { ':revision': record.revision },
    },
  };
}
export function accessChecks(event: ExchangeRecord, member?: MembershipRecord): Transaction {
  const checks: Transaction = [
    {
      ConditionCheck: {
        TableName: tableName(),
        Key: { id: event.id },
        ConditionExpression: 'exchange.#status = :status',
        ExpressionAttributeNames: { '#status': 'status' },
        ExpressionAttributeValues: { ':status': event.exchange.status },
      },
    },
  ];
  if (member) {
    const condition = membershipCondition(member);
    checks.push({
      ConditionCheck: {
        TableName: tableName(),
        Key: { id: member.id },
        ConditionExpression: `${condition.ConditionExpression} AND (attribute_not_exists(#state) OR #state = :joined) AND eventKey = :event`,
        ExpressionAttributeNames: { ...condition.ExpressionAttributeNames, '#state': 'state' },
        ExpressionAttributeValues: { ...condition.ExpressionAttributeValues, ':joined': 'joined', ':event': event.id },
      },
    });
  }
  return checks;
}
export function withdrawal(record: ChampionshipRecord, userId: string): ChampionshipRecord {
  const players = record.locked
    ? record.players.map((player) => (player.id === userId ? { ...player, withdrawn: true } : player))
    : record.players.filter((player) => player.id !== userId);
  const standings = record.locked
    ? record.standings.map((row) => (row.id === userId ? { ...row, eligible: false } : row))
    : record.standings.filter((row) => row.id !== userId);
  const belowMinimum = players.filter((player) => !player.withdrawn).length < championshipLimits.minimum;
  const status =
    belowMinimum && record.status === 'IN_PROGRESS'
      ? 'CANCELLED'
      : belowMinimum && record.status === 'READY'
        ? 'REGISTRATION_OPEN'
        : record.status;
  return nextChampionship(record, { players, standings, status });
}

// Included in the existing membership transaction so a departure cannot race a new enrollment or score.
export async function championshipDeparture(event: ExchangeRecord, userId: string): Promise<Transaction> {
  const record = await readChampionship(event);
  if (!record)
    return [
      {
        ConditionCheck: {
          TableName: tableName(),
          Key: { id: championshipKey(event) },
          ConditionExpression: 'attribute_not_exists(id)',
        },
      },
    ];
  if (!isEnrolled(record, userId) || record.status === 'CHAMPION_DECLARED' || record.status === 'CANCELLED')
    return [champCondition(record)];
  const updated = withdrawal(record, userId);
  return [
    putVersioned(updated, record),
    championshipAudit(event, `champ#${updated.revision}`, 'event-departure', userId),
    {
      Put: {
        TableName: tableName(),
        Item: {
          id: playerKey(event, userId),
          eventKey: event.id,
          userId,
          withdrawn: true,
          updatedAt: updated.updatedAt,
        },
      },
    },
    {
      Put: { TableName: tableName(), Item: { id: boardKey(event), eventKey: event.id, standings: updated.standings } },
    },
  ];
}

export async function championshipEventClosure(event: ExchangeRecord): Promise<Transaction> {
  const record = await readChampionship(event);
  if (!record)
    return [
      {
        ConditionCheck: {
          TableName: tableName(),
          Key: { id: championshipKey(event) },
          ConditionExpression: 'attribute_not_exists(id)',
        },
      },
    ];
  if (['FINISHED', 'CHAMPION_DECLARED', 'CANCELLED'].includes(record.status)) return [champCondition(record)];
  const updated = nextChampionship(record, { status: 'CANCELLED' });
  return [
    putVersioned(updated, record),
    championshipAudit(event, `champ#${updated.revision}`, 'event-closed', event.eventOwnerId),
  ];
}

export async function notifyChampionshipMembership(event: ExchangeRecord) {
  try {
    const record = await readChampionship(event);
    if (record)
      await publishChampionshipEvent({
        type: 'CHAMPIONSHIP_CHANGED',
        channel: memberEventId(event),
        championshipRevision: record.revision,
        roomRevision: 0,
        roundVersion: 0,
        serverTimestamp: Date.now(),
        payload: { status: record.status },
      });
  } catch {
    console.warn('Could not publish the committed championship membership change.');
  }
}

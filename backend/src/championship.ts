import { randomUUID } from 'node:crypto';
import {
  championshipGames,
  championshipLimits,
  type ChampionshipEvent,
  type ChampionshipGame,
  type ChampionshipRoomView,
  type ChampionshipStanding,
  type ChampionshipView,
  type RoomMode,
  type RoomPlayer,
  type RoomStatus,
} from './championship-contract.ts';
import { gameAdapter, gameAvailability, type GamePlayerState } from './championship-games.ts';
import { localChampionshipRealtime, publishChampionshipEvent } from './championship-realtime.ts';
import {
  accessChecks,
  answerKey,
  boardKey,
  champCondition,
  championshipAudit,
  championshipKey,
  contributionKey,
  enrolledPlayers,
  isEnrolled,
  newSlots,
  nextChampionship,
  playerKey,
  prizeKey,
  putVersioned,
  readChampItem,
  readChampionship,
  roomKey,
  roomSlot,
  roundKey,
  scoreKey,
  withdrawal,
  type ChampionshipRecord,
} from './championship-store.ts';
import { getAccessibleExchange, memberEventId, tableName, writeTransaction, type Transaction } from './exchanges.ts';
import { participantName } from './participants.ts';

type Access = NonNullable<Awaited<ReturnType<typeof getAccessibleExchange>>>;
type Failure = { statusCode: 400 | 403 | 404 | 409; message: string };
type RoomMember = RoomPlayer & { enrollmentId: string };
type RoomRecord = {
  id: string;
  roomId: string;
  eventKey: string;
  game: ChampionshipGame;
  mode: RoomMode;
  status: RoomStatus;
  revision: number;
  roundVersion: number;
  rounds: number;
  players: RoomMember[];
  totals: Record<string, number>;
  scores?: Record<string, number>;
};
type RoundRecord = {
  id: string;
  revision: number;
  version: number;
  startsAt: number;
  endsAt: number;
  publicState: unknown;
  privateState: unknown;
  playerStates: Record<string, GamePlayerState>;
  closed: boolean;
};
type AnswerRecord = { id: string; action: string };
type Body = Record<string, unknown>;
const missing: Failure = { statusCode: 404, message: 'This championship or room is unavailable.' };
const forbidden: Failure = { statusCode: 403, message: 'You do not have permission for this championship action.' };
const stale: Failure = { statusCode: 409, message: 'The championship or room changed. Refresh and try again.' };
const invalid = (message: string): Failure => ({ statusCode: 400, message });
const conflict = (message: string): Failure => ({ statusCode: 409, message });
const uuid = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/;
const isUuid = (value: unknown): value is string => typeof value === 'string' && uuid.test(value);
const isGame = (value: unknown): value is ChampionshipGame => championshipGames.some((game) => game === value);
const playable = (access: Access) => ['scheduled', 'active'].includes(access.record.exchange.status);
const manager = (access: Access, user: string) => access.record.eventOwnerId === user;
const terminal = (champ: ChampionshipRecord) => ['FINISHED', 'CHAMPION_DECLARED', 'CANCELLED'].includes(champ.status);
const blankPlayer = () => ({ points: 0, complete: false });
const reasonable = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= max;
const roomEligible = (champ: ChampionshipRecord, player: RoomMember) =>
  champ.players.some(
    (member) => member.id === player.id && !member.withdrawn && member.enrollmentId === player.enrollmentId,
  );
const validPlayerState = (player: GamePlayerState) =>
  Number.isFinite(player.points) && player.points >= 0 && player.points <= 100 && typeof player.complete === 'boolean';

function project(champ: ChampionshipRecord, access: Access, userId: string): ChampionshipView {
  return {
    status: champ.status,
    revision: champ.revision,
    rosterLocked: champ.locked,
    rules: champ.rules,
    players: champ.players.map(({ enrollmentId, ...player }) => player),
    games: champ.games.map((slot) => ({ ...slot, availability: gameAvailability(slot.game) })),
    leaderboard: [...champ.standings].sort(
      (a, b) => Number(b.eligible) - Number(a.eligible) || b.total - a.total || a.name.localeCompare(b.name),
    ),
    prize: champ.prize,
    champion: champ.champion,
    isOrganizer: manager(access, userId),
    canEdit: playable(access) && !terminal(champ),
    enrolled: isEnrolled(champ, userId),
    userId,
    channel: memberEventId(access.record),
    localRealtime: localChampionshipRealtime(),
    ...(localChampionshipRealtime() &&
      manager(access, userId) && { simulatedContributions: champ.contributions ?? [] }),
  };
}

async function notify(
  champ: ChampionshipRecord,
  type: ChampionshipEvent['type'] = 'CHAMPIONSHIP_CHANGED',
  room?: RoomRecord,
) {
  await publishChampionshipEvent({
    type,
    channel: memberEventId({ id: champ.eventKey }),
    championshipRevision: champ.revision,
    ...(room && { roomId: room.roomId }),
    roomRevision: room?.revision ?? 0,
    roundVersion: room?.roundVersion ?? 0,
    serverTimestamp: Date.now(),
    payload: { status: room?.status ?? champ.status },
  });
}

export async function getChampionship(
  userId: string,
  eventId: string,
): Promise<{ championship: ChampionshipView | null } | Failure> {
  const access = await getAccessibleExchange(userId, eventId);
  if (!access) return missing;
  const champ = await readChampionship(access.record);
  return { championship: champ ? project(champ, access, userId) : null };
}

export async function changeChampionship(
  userId: string,
  eventId: string,
  body: Body | null,
): Promise<{ championship: ChampionshipView } | Failure> {
  const access = await getAccessibleExchange(userId, eventId);
  if (!access) return missing;
  if (!playable(access) && !(access.record.exchange.status === 'completed' && body?.action === 'declare'))
    return conflict('The event is read-only.');
  const event = access.record;
  const action = body?.action;
  const organizer = manager(access, userId);
  const current = await readChampionship(event);
  if (action === 'create') {
    if (!organizer) return forbidden;
    if (current) return { championship: project(current, access, userId) };
    const champ: ChampionshipRecord = {
      id: championshipKey(event),
      eventKey: event.id,
      revision: 1,
      status: 'DRAFT',
      locked: false,
      rules:
        'Free entry. Three to twelve players. Five official games, up to 100 points each. Highest total wins; a tied lead requires a tie-break. Missing or unfinished games receive no points. Withdrawing forfeits prize eligibility.',
      players: [],
      games: newSlots(),
      standings: [],
      updatedAt: new Date().toISOString(),
    };
    if (
      !(await writeTransaction([
        ...accessChecks(event, access.membership),
        putVersioned(champ),
        championshipAudit(event, `champ#${champ.revision}`, 'create', userId),
      ]))
    )
      return stale;
    await notify(champ);
    return { championship: project(champ, access, userId) };
  }
  if (!current) return missing;
  if (action === 'enroll' && isEnrolled(current, userId)) return { championship: project(current, access, userId) };
  if (action === 'withdraw' && !isEnrolled(current, userId)) return { championship: project(current, access, userId) };
  if (body?.revision !== current.revision) return stale;
  if (terminal(current) && !(current.status === 'FINISHED' && action === 'declare'))
    return conflict('The championship is closed.');
  const organizerAction = action !== 'enroll' && action !== 'withdraw';
  if (organizerAction && !organizer) return forbidden;
  let patch: Partial<ChampionshipRecord> = {};
  const extra: Transaction = [];
  const active = enrolledPlayers(current);
  if (action === 'enroll') {
    if (current.status !== 'REGISTRATION_OPEN' || current.locked) return conflict('Championship enrollment is closed.');
    if (active.length >= championshipLimits.maximum) return conflict('The championship is full (12 players).');
    const player = {
      id: userId,
      name: await participantName(userId, organizer ? 'organizer' : 'participant'),
      joinedAt: new Date().toISOString(),
      withdrawn: false,
      enrollmentId: randomUUID(),
    };
    patch = {
      players: [...active, player],
      standings: [
        ...current.standings.filter((row) => row.id !== userId),
        { id: userId, name: player.name, eligible: true, scores: {}, total: 0 },
      ],
    };
    extra.push({
      Put: { TableName: tableName(), Item: { eventKey: event.id, ...player, userId, id: playerKey(event, userId) } },
    });
  } else if (action === 'withdraw') {
    patch = withdrawal(current, userId);
    extra.push({
      Put: {
        TableName: tableName(),
        Item: {
          id: playerKey(event, userId),
          eventKey: event.id,
          userId,
          withdrawn: true,
          updatedAt: new Date().toISOString(),
        },
      },
    });
  } else if (action === 'configure') {
    if (current.locked || !['DRAFT', 'REGISTRATION_OPEN', 'READY'].includes(current.status))
      return conflict('Rules and prize are locked.');
    const { rules, prize, schedule } = body ?? {};
    if (
      !reasonable(rules, 1500) ||
      !prize ||
      typeof prize !== 'object' ||
      !('name' in prize) ||
      !reasonable(prize.name, 100) ||
      !('description' in prize) ||
      typeof prize.description !== 'string' ||
      prize.description.length > 500
    )
      return invalid('Enter competition rules and one physical prize.');
    if (!schedule || typeof schedule !== 'object' || Array.isArray(schedule)) return invalid('Enter a valid schedule.');
    const dates = schedule as Record<string, unknown>;
    if (Object.keys(dates).some((key) => !isGame(key))) return invalid('Unknown scheduled game.');
    for (const value of Object.values(dates))
      if (
        value !== '' &&
        (typeof value !== 'string' || !Number.isFinite(Date.parse(value)) || !/^\d{4}-\d\d-\d\dT/.test(value))
      )
        return invalid('Choose valid game dates.');
    const games = current.games.map(({ scheduledAt, ...slot }) => {
      const at = dates[slot.game];
      return { ...slot, ...(typeof at === 'string' && at ? { scheduledAt: new Date(at).toISOString() } : {}) };
    });
    const configuredPrize = { name: prize.name.trim(), description: prize.description.trim() };
    patch = { rules: rules.trim(), prize: configuredPrize, games };
    extra.push({
      Put: {
        TableName: tableName(),
        Item: { id: prizeKey(event), eventKey: event.id, prize: configuredPrize, state: 'CONFIGURED' },
      },
    });
  } else if (action === 'open') {
    if (!['DRAFT', 'READY'].includes(current.status) || current.locked || !current.prize)
      return conflict('Configure a physical prize before opening enrollment.');
    patch = { status: 'REGISTRATION_OPEN' };
  } else if (action === 'close') {
    if (current.status !== 'REGISTRATION_OPEN' || active.length < championshipLimits.minimum)
      return conflict('Enroll at least three players before closing registration.');
    patch = { status: 'READY' };
  } else if (action === 'cancel') {
    patch = { status: 'CANCELLED' };
  } else if (action === 'declare') {
    if (current.status !== 'FINISHED' || !current.prize)
      return conflict('Complete all five official games before declaring a champion.');
    const eligible = current.standings.filter((row) => row.eligible).sort((a, b) => b.total - a.total);
    if (!eligible[0] || eligible[0].total === eligible[1]?.total)
      return conflict('A tied leaderboard requires a tie-breaker before a champion can be declared.');
    patch = { status: 'CHAMPION_DECLARED', champion: eligible[0].id };
    extra.push({
      Put: {
        TableName: tableName(),
        Item: {
          id: prizeKey(event),
          eventKey: event.id,
          prize: current.prize,
          state: 'AWARDED',
          champion: eligible[0].id,
        },
      },
    });
  } else if (action === 'simulate-contribution' || action === 'confirm-contribution') {
    if (!localChampionshipRealtime()) return forbidden;
    const contributions = current.contributions ?? [];
    const id = body?.requestId;
    if (!isUuid(id)) return invalid('Provide a contribution request identifier.');
    const existing = contributions.find((item) => item.id === id);
    if (action === 'simulate-contribution') {
      const amount = body?.amount;
      const contributor = active.find((player) => player.id === body?.contributorId);
      if (!contributor) return invalid('Choose an enrolled participant for the simulated contribution.');
      if (!Number.isInteger(amount) || Number(amount) < 1 || Number(amount) > 100_000 || contributions.length >= 30)
        return invalid('Enter a simulated whole-rupee amount.');
      if (existing)
        return existing.amount === amount && existing.contributorId === contributor.id
          ? { championship: project(current, access, userId) }
          : conflict('The request identifier was already used.');
      const entry = {
        id,
        contributorId: contributor.id,
        contributorName: contributor.name,
        amount: Number(amount),
        confirmed: false,
      };
      patch = { contributions: [...contributions, entry] };
      extra.push({
        Put: {
          TableName: tableName(),
          Item: {
            id: contributionKey(event, id),
            eventKey: event.id,
            contributorId: contributor.id,
            contributorName: contributor.name,
            amount: entry.amount,
            confirmed: false,
            simulated: true,
          },
          ConditionExpression: 'attribute_not_exists(id)',
        },
      });
    } else {
      if (!existing) return missing;
      if (existing.confirmed) return { championship: project(current, access, userId) };
      patch = { contributions: contributions.map((item) => (item.id === id ? { ...item, confirmed: true } : item)) };
      extra.push({
        Put: {
          TableName: tableName(),
          Item: {
            id: contributionKey(event, id),
            eventKey: event.id,
            contributorId: existing.contributorId,
            contributorName: existing.contributorName,
            amount: existing.amount,
            confirmed: true,
            simulated: true,
          },
        },
      });
    }
  } else return invalid('Unknown championship action.');
  const updated = nextChampionship(current, patch);
  extra.push(championshipAudit(event, `champ#${updated.revision}`, String(action), userId));
  if (patch.standings)
    extra.push({
      Put: { TableName: tableName(), Item: { id: boardKey(event), eventKey: event.id, standings: updated.standings } },
    });
  if (!(await writeTransaction([...accessChecks(event, access.membership), putVersioned(updated, current), ...extra])))
    return stale;
  await notify(updated);
  return { championship: project(updated, access, userId) };
}

async function roomView(
  room: RoomRecord,
  champ: ChampionshipRecord,
  access: Access,
  userId: string,
): Promise<ChampionshipRoomView> {
  const available = gameAdapter(room.game);
  const round = room.roundVersion ? await readChampItem<RoundRecord>(roundKey(room, room.roundVersion)) : undefined;
  const player = round?.playerStates[userId] ?? blankPlayer();
  const joined = room.players.some((item) => item.id === userId && roomEligible(champ, item));
  return {
    id: room.roomId,
    game: room.game,
    mode: room.mode,
    status: champ.status === 'CANCELLED' && room.status !== 'COMPLETED' ? 'CANCELLED' : room.status,
    revision: room.revision,
    roundVersion: room.roundVersion,
    rounds: room.rounds,
    players: room.players.map(({ enrollmentId, ...item }) => ({
      ...item,
      withdrawn: !roomEligible(champ, { ...item, enrollmentId }),
    })),
    availability: gameAvailability(room.game),
    serverTime: Date.now(),
    canManage: manager(access, userId) && playable(access) && !terminal(champ),
    isJoined: joined,
    ...(room.scores && { scores: room.scores }),
    ...(round &&
      (joined || manager(access, userId)) && {
        round: {
          version: round.version,
          startsAt: round.startsAt,
          endsAt: round.endsAt,
          publicState: round.publicState,
          submitted: joined && player.complete,
          ...(joined &&
            available?.playerView && {
              playerState: available.playerView({ userId, privateState: round.privateState, player }),
            }),
        },
      }),
  };
}

async function roomAccess(userId: string, eventId: string, roomId?: string) {
  const access = await getAccessibleExchange(userId, eventId);
  if (!access) return;
  const champ = await readChampionship(access.record);
  if (!champ || (!isEnrolled(champ, userId) && !manager(access, userId))) return;
  const room = roomId ? await readChampItem<RoomRecord>(roomKey(access.record, roomId)) : undefined;
  if (roomId && (!room || room.eventKey !== access.record.id)) return;
  return { access, champ, room };
}

export async function getChampionshipRoom(
  userId: string,
  eventId: string,
  roomId: string,
): Promise<{ room: ChampionshipRoomView } | Failure> {
  if (!isUuid(roomId)) return missing;
  const result = await roomAccess(userId, eventId, roomId);
  return result?.room ? { room: await roomView(result.room, result.champ, result.access, userId) } : missing;
}

export async function createChampionshipRoom(
  userId: string,
  eventId: string,
  body: Body | null,
): Promise<{ room: ChampionshipRoomView } | Failure> {
  const result = await roomAccess(userId, eventId);
  if (!result) return missing;
  const { access, champ } = result;
  if (!manager(access, userId)) return forbidden;
  const { game, mode, requestId, revision } = body ?? {};
  if (!isGame(game) || (mode !== 'official' && mode !== 'practice') || !isUuid(requestId))
    return invalid('Choose a game, room mode and request identifier.');
  const field = roomSlot(mode);
  const slot = champ.games.find((item) => item.game === game)!;
  const existingId = slot[field];
  if (existingId) {
    const existing = await readChampItem<RoomRecord>(roomKey(access.record, existingId));
    if (
      existing &&
      (existing.roomId === requestId || mode === 'official' || !['COMPLETED', 'CANCELLED'].includes(existing.status))
    )
      return { room: await roomView(existing, champ, access, userId) };
  }
  if (!playable(access) || terminal(champ) || champ.status === 'DRAFT')
    return conflict('Open championship enrollment before creating rooms.');
  if (revision !== champ.revision) return stale;
  const room: RoomRecord = {
    id: roomKey(access.record, requestId),
    roomId: requestId,
    eventKey: access.record.id,
    game,
    mode,
    status: 'LOBBY',
    revision: 1,
    roundVersion: 0,
    rounds: gameAdapter(game)?.rounds ?? 0,
    players: [],
    totals: {},
  };
  const updated = nextChampionship(champ, {
    games: champ.games.map((item) => (item.game === game ? { ...item, [field]: requestId } : item)),
  });
  if (
    !(await writeTransaction([
      ...accessChecks(access.record, access.membership),
      putVersioned(updated, champ),
      putVersioned(room),
      championshipAudit(access.record, `champ#${updated.revision}`, 'create-room', userId),
    ]))
  )
    return stale;
  await notify(updated, 'ROOM_CHANGED', room);
  return { room: await roomView(room, updated, access, userId) };
}

export async function changeChampionshipRoom(
  userId: string,
  eventId: string,
  roomId: string,
  body: Body | null,
): Promise<{ room: ChampionshipRoomView } | Failure> {
  if (!isUuid(roomId)) return missing;
  if (!body) return invalid('Provide a room action.');
  const action = body.action;
  for (let attempt = 0; attempt < 5; attempt++) {
    const result = await roomAccess(userId, eventId, roomId);
    if (!result?.room) return missing;
    const { access, champ, room } = result;
    const event = access.record;
    const organizer = manager(access, userId);
    const eligible = isEnrolled(champ, userId);
    const joined = room.players.find((player) => player.id === userId && roomEligible(champ, player));
    const active = room.players.filter((player) => roomEligible(champ, player));
    if (action === 'join' && joined && eligible) return { room: await roomView(room, champ, access, userId) };
    if (!playable(access) || terminal(champ)) return conflict('The championship is read-only.');
    if (action !== 'submit' && body?.revision !== room.revision) return stale;
    let next: RoomRecord = { ...room, revision: room.revision + 1 };
    let nextChamp = champ;
    const extra: Transaction = [];
    const adapter = gameAdapter(room.game);
    let kind: ChampionshipEvent['type'] = 'ROOM_CHANGED';
    if (action === 'join' || action === 'ready' || action === 'leave') {
      if (!eligible) return forbidden;
      if (room.status !== 'LOBBY') return conflict('The lobby has closed. Reconnect to recover your existing room.');
      if (action === 'join') {
        const member = champ.players.find((player) => player.id === userId)!;
        next.players = [
          ...active,
          { id: userId, name: member.name, ready: false, withdrawn: false, enrollmentId: member.enrollmentId },
        ];
      } else if (action === 'leave') next.players = room.players.filter((player) => player.id !== userId);
      else {
        if (!joined || typeof body?.ready !== 'boolean') return invalid('Join the lobby before marking ready.');
        next.players = room.players.map((player) =>
          player.id === userId ? { ...player, ready: body.ready as boolean } : player,
        );
      }
    } else if (action === 'start' || action === 'next-round') {
      if (!organizer) return forbidden;
      if (!adapter)
        return conflict('This game is upcoming. Its lobby is available, but gameplay has not been implemented.');
      if (action === 'start') {
        if (
          room.status !== 'LOBBY' ||
          active.length < championshipLimits.minimum ||
          active.some((player) => !player.ready)
        )
          return conflict('At least three joined players must be ready.');
        if (room.mode === 'official') {
          if (!['READY', 'IN_PROGRESS'].includes(champ.status) || active.length !== enrolledPlayers(champ).length)
            return conflict('Close enrollment and have all competitive players join and ready up.');
          const slot = champ.games.find((item) => item.game === room.game)!;
          if (slot.completed || (slot.scheduledAt && Date.parse(slot.scheduledAt) > Date.now()))
            return conflict('This official game is already scored or has not reached its scheduled time.');
          if (champ.activeOfficialRoom) return conflict('Finish the current official game first.');
          nextChamp = nextChampionship(champ, { status: 'IN_PROGRESS', locked: true, activeOfficialRoom: room.roomId });
        }
        next.rounds = adapter.rounds;
        next.players = active;
      } else if (room.status !== 'BETWEEN_ROUNDS' || room.roundVersion >= room.rounds)
        return conflict('The next round is unavailable.');
      if (active.length < championshipLimits.minimum)
        return conflict('At least three active room players are required.');
      const version = room.roundVersion + 1;
      const seed = adapter.createRound({ version, players: active.map((player) => player.id) });
      if (!Number.isInteger(seed.durationMs) || seed.durationMs < 100 || seed.durationMs > 300_000)
        return conflict('The game supplied an invalid round duration.');
      const startsAt = Date.now();
      const round: RoundRecord = {
        id: roundKey(room, version),
        revision: 1,
        version,
        startsAt,
        endsAt: startsAt + seed.durationMs,
        publicState: seed.publicState,
        privateState: seed.privateState,
        playerStates: {},
        closed: false,
      };
      next = { ...next, status: 'ROUND_ACTIVE', roundVersion: version };
      extra.push(putVersioned(round));
      kind = 'ROUND_STARTED';
    } else if (action === 'submit') {
      if (!eligible || !joined) return forbidden;
      const submitted = JSON.stringify(body.input);
      if (!submitted || Buffer.byteLength(submitted) > 4096) return invalid('Provide a valid game action.');
      if (!isUuid(body.requestId) || !Number.isInteger(body.roundVersion) || Number(body.roundVersion) < 1)
        return invalid('Provide the round and request identifier.');
      const key = answerKey(room, Number(body.roundVersion), userId, body.requestId);
      const prior = await readChampItem<AnswerRecord>(key);
      if (prior)
        return prior.action === submitted
          ? { room: await roomView(room, champ, access, userId) }
          : conflict('This request identifier has already been used.');
      if (!adapter || room.status !== 'ROUND_ACTIVE' || body.roundVersion !== room.roundVersion)
        return conflict('This round is unavailable or has changed.');
      const round = await readChampItem<RoundRecord>(roundKey(room, room.roundVersion));
      if (!round) return stale;
      if (round.closed || Date.now() < round.startsAt || Date.now() >= round.endsAt)
        return conflict('The round deadline has passed.');
      const player = round.playerStates[userId] ?? blankPlayer();
      if (player.complete) return conflict('You have already completed this round.');
      const players = active.map((item) => item.id);
      const applied = adapter.applyAction({
        userId,
        action: body.input,
        roundVersion: round.version,
        privateState: round.privateState,
        publicState: round.publicState,
        player,
        players,
        playerStates: round.playerStates,
      });
      if (
        !applied ||
        !validPlayerState(applied.player) ||
        Object.entries(applied.playerUpdates ?? {}).some(
          ([id, state]) => !players.includes(id) || !validPlayerState(state),
        )
      )
        return invalid('This game action is invalid.');
      const updatedRound = {
        ...round,
        revision: round.revision + 1,
        playerStates: { ...round.playerStates, ...applied.playerUpdates, [userId]: applied.player },
        ...(applied.privateState !== undefined && { privateState: applied.privateState }),
        ...(applied.publicState !== undefined && { publicState: applied.publicState }),
      };
      if (Buffer.byteLength(JSON.stringify(updatedRound)) > 300_000)
        return conflict('The round storage limit has been reached.');
      extra.push(putVersioned(updatedRound, round), {
        Put: {
          TableName: tableName(),
          Item: { id: key, action: submitted, userId, acceptedAt: Date.now() },
          ConditionExpression: 'attribute_not_exists(id)',
        },
      });
      kind = 'ACTION_ACCEPTED';
    } else if (action === 'advance') {
      if (!organizer && (!eligible || !joined)) return forbidden;
      if (!adapter || room.status !== 'ROUND_ACTIVE') return conflict('There is no active round.');
      const round = await readChampItem<RoundRecord>(roundKey(room, room.roundVersion));
      if (!round || round.closed || Date.now() < round.endsAt)
        return conflict('The round has not reached its deadline.');
      const totals = { ...room.totals };
      for (const player of active)
        totals[player.id] = (totals[player.id] ?? 0) + (round.playerStates[player.id]?.points ?? 0);
      const closedRound: RoundRecord = { ...round, revision: round.revision + 1, closed: true };
      extra.push(putVersioned(closedRound, round));
      next = { ...next, totals, status: 'BETWEEN_ROUNDS' };
      kind = 'ROUND_COMPLETED';
      if (room.roundVersion === room.rounds) {
        const scores = Object.fromEntries(
          active.map((player) => [
            player.id,
            Math.min(100, Math.round(((totals[player.id] ?? 0) / room.rounds) * 100) / 100),
          ]),
        );
        next = { ...next, status: 'COMPLETED', scores };
        kind = 'GAME_COMPLETED';
        if (room.mode === 'official') {
          const slot = champ.games.find((item) => item.game === room.game)!;
          if (slot.completed || slot.officialRoom !== room.roomId)
            return conflict('This official game already has a score.');
          const standings: ChampionshipStanding[] = champ.standings.map((row) =>
            row.eligible
              ? {
                  ...row,
                  scores: { ...row.scores, [room.game]: scores[row.id] ?? 0 },
                  total: Math.round((row.total + (scores[row.id] ?? 0)) * 100) / 100,
                }
              : row,
          );
          const games = champ.games.map((item) => (item.game === room.game ? { ...item, completed: true } : item));
          nextChamp = nextChampionship(champ, {
            games,
            standings,
            activeOfficialRoom: null,
            status: games.every((game) => game.completed) ? 'FINISHED' : 'IN_PROGRESS',
          });
          for (const [playerId, score] of Object.entries(scores))
            extra.push({
              Put: {
                TableName: tableName(),
                Item: {
                  id: scoreKey(event, room.game, playerId),
                  eventKey: event.id,
                  game: room.game,
                  playerId,
                  score,
                  roomId,
                },
                ConditionExpression: 'attribute_not_exists(id)',
              },
            });
          extra.push({ Put: { TableName: tableName(), Item: { id: boardKey(event), eventKey: event.id, standings } } });
        }
      }
    } else if (action === 'cancel') {
      if (!organizer) return forbidden;
      if (room.status === 'COMPLETED' || room.mode === 'official')
        return conflict('Only unfinished practice rooms can be cancelled.');
      next.status = 'CANCELLED';
    } else return invalid('Unknown room action.');
    const champWrite = nextChamp === champ ? champCondition(champ) : putVersioned(nextChamp, champ);
    if (['start', 'next-round', 'advance', 'cancel'].includes(String(action))) {
      extra.push(championshipAudit(event, `room#${room.roomId}#${next.revision}`, String(action), userId));
    }
    if (
      !(await writeTransaction([
        ...accessChecks(event, access.membership),
        champWrite,
        putVersioned(next, room),
        ...extra,
      ]))
    ) {
      if (action === 'submit') continue;
      return stale;
    }
    await notify(nextChamp, kind, next);
    return { room: await roomView(next, nextChamp, access, userId) };
  }
  return stale;
}

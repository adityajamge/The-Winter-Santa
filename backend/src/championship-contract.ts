export const championshipPath = '/api/events/{eventId}/championship';
export const championshipRoomsPath = `${championshipPath}/rooms`;
export const championshipRoomPath = `${championshipRoomsPath}/{roomId}`;
export const championshipGames = ['trivia', 'emoji', 'scribble', 'memory', 'snowman'] as const;
export type ChampionshipGame = (typeof championshipGames)[number];
export const championshipGameNames: Record<ChampionshipGame, string> = {
  trivia: 'Christmas Trivia Battle',
  emoji: 'Emoji Decode',
  scribble: 'Santa Scribble',
  memory: 'Christmas Memory Battle',
  snowman: 'Save the Snowman',
};
export const championshipLimits = {
  minimum: 3,
  maximum: 12,
  pointsPerGame: 100,
  totalPoints: 500,
  rounds: 20,
} as const;
export type ChampionshipStatus =
  'DRAFT' | 'REGISTRATION_OPEN' | 'READY' | 'IN_PROGRESS' | 'FINISHED' | 'CHAMPION_DECLARED' | 'CANCELLED';
export type RoomMode = 'official' | 'practice';
export type RoomStatus = 'LOBBY' | 'ROUND_ACTIVE' | 'BETWEEN_ROUNDS' | 'COMPLETED' | 'CANCELLED';
export type GameAvailability = 'upcoming' | 'demo' | 'available';
export type ChampionshipPlayer = { id: string; name: string; joinedAt: string; withdrawn: boolean };
export type ChampionshipPrize = { name: string; description: string };
export type ChampionshipGameSlot = {
  game: ChampionshipGame;
  scheduledAt?: string;
  officialRoom?: string;
  practiceRoom?: string;
  completed: boolean;
  availability: GameAvailability;
};
export type ChampionshipStanding = {
  id: string;
  name: string;
  eligible: boolean;
  scores: Partial<Record<ChampionshipGame, number>>;
  total: number;
};
export type ChampionshipNotice = { status: ChampionshipStatus; revision: number; nextGame?: string };
export type ChampionshipView = {
  status: ChampionshipStatus;
  revision: number;
  rosterLocked: boolean;
  rules: string;
  players: ChampionshipPlayer[];
  games: ChampionshipGameSlot[];
  leaderboard: ChampionshipStanding[];
  prize?: ChampionshipPrize;
  champion?: string;
  isOrganizer: boolean;
  canEdit: boolean;
  enrolled: boolean;
  userId: string;
  channel: string;
  localRealtime: boolean;
  simulatedContributions?: {
    id: string;
    contributorId: string;
    contributorName: string;
    amount: number;
    confirmed: boolean;
  }[];
};
export type RoomPlayer = { id: string; name: string; ready: boolean; withdrawn: boolean };
export type RoundView = {
  version: number;
  startsAt: number;
  endsAt: number;
  publicState: unknown;
  playerState?: unknown;
  submitted: boolean;
};
export type ChampionshipRoomView = {
  id: string;
  game: ChampionshipGame;
  mode: RoomMode;
  status: RoomStatus;
  revision: number;
  roundVersion: number;
  rounds: number;
  players: RoomPlayer[];
  round?: RoundView;
  availability: GameAvailability;
  serverTime: number;
  canManage: boolean;
  isJoined: boolean;
  scores?: Record<string, number>;
};
export type ChampionshipEvent = {
  type:
    | 'CHAMPIONSHIP_CHANGED'
    | 'ROOM_CHANGED'
    | 'ROUND_STARTED'
    | 'ACTION_ACCEPTED'
    | 'ROUND_COMPLETED'
    | 'GAME_COMPLETED';
  channel: string;
  championshipRevision: number;
  roomId?: string;
  roomRevision: number;
  roundVersion: number;
  serverTimestamp: number;
  payload: { status: ChampionshipStatus | RoomStatus };
};

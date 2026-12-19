import type { ChampionshipGame, GameAvailability } from './championship-contract.ts';

export type GameRoundSeed = { durationMs: number; publicState: unknown; privateState: unknown };
export type GamePlayerState = { state?: unknown; points: number; complete: boolean };
export type GameActionResult = {
  player: GamePlayerState;
  playerUpdates?: Record<string, GamePlayerState>;
  publicState?: unknown;
  privateState?: unknown;
};
export type GameAdapter = {
  availability: Exclude<GameAvailability, 'upcoming'>;
  rounds: number;
  createRound: (input: { version: number; players: string[] }) => GameRoundSeed;
  applyAction: (input: {
    userId: string;
    action: unknown;
    roundVersion: number;
    privateState: unknown;
    publicState: unknown;
    player: GamePlayerState;
    players: string[];
    playerStates: Readonly<Record<string, GamePlayerState>>;
  }) => GameActionResult | undefined;
  playerView?: (input: { userId: string; privateState: unknown; player: GamePlayerState }) => unknown;
};

const adapters = new Map<ChampionshipGame, GameAdapter>();
export function registerChampionshipGame(game: ChampionshipGame, adapter: GameAdapter) {
  if (!Number.isInteger(adapter.rounds) || adapter.rounds < 1 || adapter.rounds > 20)
    throw new Error('Invalid game round count.');
  adapters.set(game, adapter);
}
export function gameAdapter(game: ChampionshipGame) {
  return adapters.get(game);
}
export function gameAvailability(game: ChampionshipGame): GameAvailability {
  return adapters.get(game)?.availability ?? 'upcoming';
}

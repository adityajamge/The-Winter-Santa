import { championshipGames } from '../src/championship-contract.ts';
import { registerChampionshipGame } from '../src/championship-games.ts';

// Exercises the engine's boundaries without implementing or imitating any of the five games.
export function installChampionshipDemoGames(durationMs = 15_000) {
  for (const game of championshipGames) {
    registerChampionshipGame(game, {
      availability: 'demo',
      rounds: 2,
      createRound: () => ({
        durationMs,
        publicState: { prompt: 'Confirm the neutral test action before the timer expires.' },
        privateState: { solution: 'confirm', hiddenMarker: 'local-engine-private-fixture' },
      }),
      applyAction({ action, privateState }) {
        if (action !== privateState.solution) return;
        return { player: { points: 100, complete: true } };
      },
    });
  }
}

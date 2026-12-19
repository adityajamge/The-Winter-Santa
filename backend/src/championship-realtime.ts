import type { ChampionshipEvent } from './championship-contract.ts';

export type ChampionshipPublisher = (event: ChampionshipEvent) => void | Promise<void>;
let publisher: ChampionshipPublisher | undefined;
let local = false;

export function configureChampionshipPublisher(next: ChampionshipPublisher, localTransport = false) {
  publisher = next;
  local = localTransport;
}

export function localChampionshipRealtime() {
  return local;
}

// Delivery is a hint. Committed state remains authoritative when delivery fails.
export async function publishChampionshipEvent(event: ChampionshipEvent) {
  try {
    await publisher?.(event);
  } catch {
    console.warn('Championship update delivery failed; clients can recover the committed snapshot.');
  }
}

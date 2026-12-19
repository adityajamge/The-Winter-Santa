import { randomInt } from 'node:crypto';
import type { ExclusionRule } from './exchanges-contract.ts';

export type Assignment = { santaId: string; recipientId: string };

function shuffled(ids: readonly string[]): string[] {
  const result = [...ids];
  for (let i = result.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

// Hopcroft-Karp on separate giver and recipient sets, with randomized traversal.
export function matchParticipants(ids: readonly string[], rules: readonly ExclusionRule[]): Assignment[] | undefined {
  if (new Set(ids).size !== ids.length) return;
  const givers = shuffled(ids);
  const recipients = shuffled(ids);
  const blocked = new Map(ids.map((id) => [id, new Set([id])]));
  for (const { firstId, secondId } of rules) {
    blocked.get(firstId)?.add(secondId);
    blocked.get(secondId)?.add(firstId);
  }

  const givesTo = new Map<string, string>();
  const receivesFrom = new Map<string, string>();
  const distance = new Map<string, number>();

  function layer(): number {
    distance.clear();
    const queue = givers.filter((giver) => !givesTo.has(giver));
    for (const giver of queue) distance.set(giver, 0);
    let shortest = Infinity;
    for (let i = 0; i < queue.length; i++) {
      const giver = queue[i];
      const next = distance.get(giver)! + 1;
      if (next > shortest) continue;
      for (const recipient of recipients) {
        if (blocked.get(giver)!.has(recipient)) continue;
        const previous = receivesFrom.get(recipient);
        if (previous === undefined) shortest = next;
        else if (!distance.has(previous) && next < shortest) {
          distance.set(previous, next);
          queue.push(previous);
        }
      }
    }
    return shortest;
  }

  function augment(giver: string, shortest: number): boolean {
    const next = distance.get(giver)! + 1;
    for (const recipient of recipients) {
      if (blocked.get(giver)!.has(recipient)) continue;
      const previous = receivesFrom.get(recipient);
      const reachesFreeRecipient = previous === undefined && next === shortest;
      const extendsPath = previous !== undefined && distance.get(previous) === next && augment(previous, shortest);
      if (reachesFreeRecipient || extendsPath) {
        givesTo.set(giver, recipient);
        receivesFrom.set(recipient, giver);
        return true;
      }
    }
    distance.delete(giver);
    return false;
  }

  let shortest = layer();
  while (Number.isFinite(shortest)) {
    for (const giver of givers) if (!givesTo.has(giver)) augment(giver, shortest);
    shortest = layer();
  }
  if (givesTo.size !== ids.length) return;
  return [...givesTo].map(([santaId, recipientId]) => ({ santaId, recipientId }));
}

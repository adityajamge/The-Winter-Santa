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

function prohibitedRecipients(ids: readonly string[], rules: readonly ExclusionRule[]) {
  const blocked = new Map(ids.map((id) => [id, new Set([id])]));
  for (const { firstId, secondId } of rules) {
    blocked.get(firstId)?.add(secondId);
    blocked.get(secondId)?.add(firstId);
  }
  return blocked;
}

// Hopcroft-Karp on separate giver and recipient sets, with randomized traversal.
export function matchParticipants(ids: readonly string[], rules: readonly ExclusionRule[]): Assignment[] | undefined {
  if (new Set(ids).size !== ids.length) return;
  const givers = shuffled(ids);
  const recipients = shuffled(ids);
  const blocked = prohibitedRecipients(ids, rules);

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

// Hungarian minimum-cost bipartite assignment. Preserving an old edge costs zero,
// a changed recipient costs one, and a forbidden edge costs more than any valid solution.
function minimumCostMatching(ids: string[], previous: Map<string, string>, blocked: Map<string, Set<string>>): Assignment[] | undefined {
  const size = ids.length;
  const rowPotential = Array<number>(size + 1).fill(0);
  const columnPotential = Array<number>(size + 1).fill(0);
  const matching = Array<number>(size + 1).fill(0);
  const predecessor = Array<number>(size + 1).fill(0);

  for (let row = 1; row <= size; row++) {
    matching[0] = row;
    const distances = Array<number>(size + 1).fill(Infinity);
    const visited = Array<boolean>(size + 1).fill(false);
    let column = 0;
    do {
      visited[column] = true;
      const current = matching[column];
      const santa = ids[current - 1];
      let delta = Infinity;
      let nextColumn = 0;
      for (let next = 1; next <= size; next++) {
        if (visited[next]) continue;
        const recipient = ids[next - 1];
        const cost = blocked.get(santa)!.has(recipient) ? size + 1 : previous.get(santa) === recipient ? 0 : 1;
        const distance = cost - rowPotential[current] - columnPotential[next];
        if (distance < distances[next]) {
          distances[next] = distance;
          predecessor[next] = column;
        }
        if (distances[next] < delta) {
          delta = distances[next];
          nextColumn = next;
        }
      }
      for (let next = 0; next <= size; next++) {
        if (visited[next]) {
          rowPotential[matching[next]] += delta;
          columnPotential[next] -= delta;
        } else {
          distances[next] -= delta;
        }
      }
      column = nextColumn;
    } while (matching[column] !== 0);

    do {
      const prior = predecessor[column];
      matching[column] = matching[prior];
      column = prior;
    } while (column !== 0);
  }

  const assignments = ids.map((recipientId, index) => ({ santaId: ids[matching[index + 1] - 1], recipientId }));
  return assignments.every(({ santaId, recipientId }) => !blocked.get(santaId)!.has(recipientId)) ? assignments : undefined;
}

export function repairAssignments(existing: readonly Assignment[], departed: string, rules: readonly ExclusionRule[]): { assignments: Assignment[]; method: 'direct' | 'minimum-cost' } | undefined {
  const previous = new Map(existing.map(({ santaId, recipientId }) => [santaId, recipientId]));
  const ids = [...previous.keys()];
  const oldRecipients = new Set(previous.values());
  if (existing.length < 4 || ids.length !== existing.length || oldRecipients.size !== ids.length || !ids.every((id) => oldRecipients.has(id))) return;
  const formerRecipient = previous.get(departed);
  const formerSanta = existing.find(({ recipientId }) => recipientId === departed)?.santaId;
  if (!formerRecipient || !formerSanta) return;
  if (existing.some(({ santaId, recipientId }) => santaId === recipientId)) return;

  const remaining = ids.filter((id) => id !== departed);
  const blocked = prohibitedRecipients(remaining, rules);
  const unchanged = existing.filter(({ santaId }) => santaId !== departed).map(({ santaId, recipientId }) => ({ santaId, recipientId }));
  if (!blocked.get(formerSanta)?.has(formerRecipient)) {
    const direct = unchanged.map(({ santaId, recipientId }) => ({ santaId, recipientId: santaId === formerSanta ? formerRecipient : recipientId }));
    if (direct.every(({ santaId, recipientId }) => !blocked.get(santaId)!.has(recipientId))) return { assignments: direct, method: 'direct' };
  }

  const assignments = minimumCostMatching(remaining, previous, blocked);
  return assignments && { assignments, method: 'minimum-cost' };
}

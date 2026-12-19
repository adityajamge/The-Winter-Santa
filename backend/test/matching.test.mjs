import assert from 'node:assert/strict';
import { test } from 'node:test';
import { matchParticipants } from '../src/matching.ts';

function allowed(first, second, rules) {
  return first !== second && !rules.some(({ firstId, secondId }) =>
    (firstId === first && secondId === second) || (firstId === second && secondId === first));
}

function hasPerfectMatching(ids, rules, index = 0, unused = ids) {
  if (index === ids.length) return true;
  return unused.some((recipient) => allowed(ids[index], recipient, rules) &&
    hasPerfectMatching(ids, rules, index + 1, unused.filter((id) => id !== recipient)));
}

function check(ids, rules, assignments) {
  assert.equal(assignments.length, ids.length);
  assert.deepEqual(assignments.map(({ santaId }) => santaId).sort(), [...ids].sort());
  assert.deepEqual(assignments.map(({ recipientId }) => recipientId).sort(), [...ids].sort());
  assert(assignments.every(({ santaId, recipientId }) => allowed(santaId, recipientId, rules)));
}

test('matching agrees with exhaustive search for every mutual-exclusion graph of three to five participants', () => {
  for (let size = 3; size <= 5; size++) {
    const ids = Array.from({ length: size }, (_, index) => `p${index}`);
    const pairs = ids.flatMap((firstId, index) => ids.slice(index + 1).map((secondId) => ({ firstId, secondId })));
    for (let mask = 0; mask < 2 ** pairs.length; mask++) {
      const rules = pairs.filter((_, index) => mask & (1 << index));
      const matching = matchParticipants(ids, rules);
      assert.equal(Boolean(matching), hasPerfectMatching(ids, rules), `size ${size}, mask ${mask}`);
      if (matching) check(ids, rules, matching);
    }
  }
});

test('randomized matching produces varied valid assignments and handles a larger roster', () => {
  const ids = Array.from({ length: 12 }, (_, index) => `p${index}`);
  const rules = [{ firstId: 'p0', secondId: 'p1' }, { firstId: 'p0', secondId: 'p2' }];
  const results = new Set();
  for (let attempt = 0; attempt < 20; attempt++) {
    const result = matchParticipants(ids, rules);
    check(ids, rules, result);
    results.add(JSON.stringify([...result].sort((first, second) => first.santaId.localeCompare(second.santaId))));
  }
  assert(results.size > 1);
  const large = Array.from({ length: 300 }, (_, index) => `guest-${index}`);
  check(large, [], matchParticipants(large, []));
});

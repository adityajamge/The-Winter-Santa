import assert from 'node:assert/strict';
import { test } from 'node:test';
import { repairAssignments } from '../src/matching.ts';

const cycle = (ids) => ids.map((santaId, index) => ({ santaId, recipientId: ids[(index + 1) % ids.length] }));
const valid = (santa, recipient, rules) => santa !== recipient && !rules.some(({ firstId, secondId }) =>
  (firstId === santa && secondId === recipient) || (secondId === santa && firstId === recipient));

function optimalCost(existing, departed, rules) {
  const remaining = existing.filter(({ santaId }) => santaId !== departed);
  const ids = remaining.map(({ santaId }) => santaId);
  function search(index, unused) {
    if (index === remaining.length) return 0;
    const { santaId, recipientId } = remaining[index];
    return Math.min(...unused.filter((recipient) => valid(santaId, recipient, rules)).map((recipient) =>
      Number(recipient !== recipientId) + search(index + 1, unused.filter((id) => id !== recipient))));
  }
  return search(0, ids);
}

function checkRepair(existing, departed, rules) {
  const result = repairAssignments(existing, departed, rules);
  const optimum = optimalCost(existing, departed, rules);
  if (!Number.isFinite(optimum)) { assert.equal(result, undefined); return; }
  assert(result, 'A valid matching exists');
  const ids = existing.map(({ santaId }) => santaId).filter((id) => id !== departed).sort();
  const { assignments } = result;
  assert.deepEqual(assignments.map(({ santaId }) => santaId).sort(), ids);
  assert.deepEqual(assignments.map(({ recipientId }) => recipientId).sort(), ids);
  assert(assignments.every(({ santaId, recipientId }) => valid(santaId, recipientId, rules)));
  const changes = assignments.filter(({ santaId, recipientId }) => existing.find((item) => item.santaId === santaId).recipientId !== recipientId).length;
  assert.equal(changes, optimum, 'The repair must preserve the largest possible number of assignments.');
  return result;
}

test('direct repair preserves all but the affected giver, and multiple sequential repairs stay valid', () => {
  const first = checkRepair(cycle(['a', 'b', 'c', 'd', 'e']), 'b', []);
  assert.equal(first.method, 'direct');
  assert.equal(first.assignments.find(({ santaId }) => santaId === 'a').recipientId, 'c');
  const second = checkRepair(first.assignments, 'c', []);
  assert.equal(second.method, 'direct');
  assert.equal(second.assignments.find(({ santaId }) => santaId === 'a').recipientId, 'd');
  assert.equal(repairAssignments(second.assignments, 'd', []), undefined);
});

test('minimum-cost fallback handles blocked direct edges and two-person cycles', () => {
  const five = cycle(['a', 'b', 'c', 'd', 'e']);
  assert.equal(checkRepair(five, 'b', [{ firstId: 'a', secondId: 'c' }]).method, 'minimum-cost');
  const twoCycle = [...cycle(['a', 'b']), ...cycle(['c', 'd', 'e'])];
  assert.equal(checkRepair(twoCycle, 'b', []).method, 'minimum-cost');
  checkRepair(cycle(['a', 'b', 'c', 'd']), 'b', [{ firstId: 'a', secondId: 'c' }]);
});

test('repair minimizes changed assignments for every compatible rule set on four to six participants', () => {
  for (let size = 4; size <= 6; size++) {
    const ids = Array.from({ length: size }, (_, index) => `p${index}`);
    const assignments = cycle(ids);
    const pairs = ids.flatMap((firstId, index) => ids.slice(index + 1).map((secondId) => ({ firstId, secondId })))
      .filter(({ firstId, secondId }) => !assignments.some(({ santaId, recipientId }) => (santaId === firstId && recipientId === secondId) || (santaId === secondId && recipientId === firstId)));
    for (let mask = 0; mask < 2 ** pairs.length; mask++) {
      const rules = pairs.filter((_, index) => mask & (1 << index));
      for (const member of ids) checkRepair(assignments, member, rules);
    }
  }
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { draw } from '../src/draw.js';

/** Deterministic PRNG (mulberry32) so failures are reproducible. */
function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function ids(n) {
  return Array.from({ length: n }, (_, i) => `p${i}`);
}

function assertDerangement(result, people) {
  assert.ok(result instanceof Map, 'result should be a Map');
  assert.equal(result.size, people.length, 'every participant is a santa');
  const giftees = new Set(result.values());
  assert.equal(giftees.size, people.length, 'every participant is drawn exactly once');
  for (const p of people) {
    assert.ok(result.has(p), `${p} must give`);
    assert.ok(giftees.has(p), `${p} must receive`);
    assert.notEqual(result.get(p), p, `${p} must not draw themselves`);
  }
}

test('derangement property holds over 200 random runs', () => {
  for (let run = 0; run < 200; run++) {
    const rng = seeded(1000 + run);
    const n = 3 + Math.floor(rng() * 18); // 3..20 people
    const people = ids(n);
    const result = draw(people, [], rng);
    assertDerangement(result, people);
  }
});

test('n=3 works and produces one of the two valid 3-cycles', () => {
  const people = ['a', 'b', 'c'];
  for (let run = 0; run < 50; run++) {
    const result = draw(people, [], seeded(run));
    assertDerangement(result, people);
    const chain = `${result.get('a')}${result.get('b')}${result.get('c')}`;
    assert.ok(chain === 'bca' || chain === 'cab', `unexpected 3-cycle ${chain}`);
  }
});

test('exclusions are honored symmetrically', () => {
  const people = ids(8);
  const exclusions = [
    { aId: 'p0', bId: 'p1' },
    { aId: 'p2', bId: 'p3' },
    { aId: 'p4', bId: 'p5' },
  ];
  for (let run = 0; run < 200; run++) {
    const result = draw(people, exclusions, seeded(50000 + run));
    assertDerangement(result, people);
    for (const { aId, bId } of exclusions) {
      assert.notEqual(result.get(aId), bId, `${aId} must not draw ${bId}`);
      assert.notEqual(result.get(bId), aId, `${bId} must not draw ${aId}`);
    }
  }
});

test('accepts exclusions as [a, b] tuples too', () => {
  const people = ids(5);
  const result = draw(people, [['p0', 'p1']], seeded(7));
  assertDerangement(result, people);
  assert.notEqual(result.get('p0'), 'p1');
  assert.notEqual(result.get('p1'), 'p0');
});

test('impossible case returns null: 3 people where A is excluded from both others', () => {
  // A cannot give to B or C, and cannot give to A -> no giftee for A.
  const result = draw(['A', 'B', 'C'], [{ aId: 'A', bId: 'B' }, { aId: 'A', bId: 'C' }], seeded(1));
  assert.equal(result, null);
});

test('impossible case returns null: 4 people where A is excluded from everyone', () => {
  // Couples {A,B} and {C,D} plus A-C, B-D and A-D exclusions leave A with no giftee.
  const result = draw(
    ['A', 'B', 'C', 'D'],
    [
      { aId: 'A', bId: 'B' },
      { aId: 'C', bId: 'D' },
      { aId: 'A', bId: 'C' },
      { aId: 'B', bId: 'D' },
      { aId: 'A', bId: 'D' },
    ],
    seeded(2),
  );
  assert.equal(result, null);
});

test('impossible case that passes the per-person check but has no perfect matching', () => {
  // 4 people. Everyone has at least one option, but a Hall-violation makes it impossible:
  // A and B may only give to C (A-D, B-D excluded, A-B excluded).
  // A: options {C}; B: options {C}; two santas need the same single giftee.
  const result = draw(
    ['A', 'B', 'C', 'D'],
    [
      { aId: 'A', bId: 'B' },
      { aId: 'A', bId: 'D' },
      { aId: 'B', bId: 'D' },
    ],
    seeded(3),
  );
  assert.equal(result, null);
});

test('hard-but-possible case is solved by backtracking (rejection sampling alone would be unlikely)', () => {
  // A long chain where each person may give to exactly one other: forced cycle.
  // p_i can give only to p_{i+1}: exclude every other pair.
  const n = 12;
  const people = ids(n);
  const exclusions = [];
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const forward = (i + 1) % n === j; // i -> j allowed
      const backward = (j + 1) % n === i; // j -> i allowed
      if (!forward && !backward) exclusions.push({ aId: people[i], bId: people[j] });
    }
  }
  const result = draw(people, exclusions, seeded(99));
  assertDerangement(result, people);
  for (let i = 0; i < n; i++) {
    const g = result.get(people[i]);
    const ok = g === people[(i + 1) % n] || g === people[(i + n - 1) % n];
    assert.ok(ok, `${people[i]} drew ${g}, expected a neighbour`);
  }
});

test('fewer than 2 participants returns null', () => {
  assert.equal(draw([], [], seeded(1)), null);
  assert.equal(draw(['solo'], [], seeded(1)), null);
});

test('duplicate ids are de-duplicated', () => {
  const result = draw(['a', 'a', 'b', 'c'], [], seeded(5));
  assertDerangement(result, ['a', 'b', 'c']);
});

test('exclusions referring to unknown ids are ignored', () => {
  const people = ids(4);
  const result = draw(people, [{ aId: 'ghost', bId: 'p0' }, { aId: 'p1', bId: 'p1' }], seeded(11));
  assertDerangement(result, people);
});

test('infeasible Hall violation at scale is rejected fast (no factorial backtracking)', () => {
  // 12 people who may only give to the same 11 others (plus 18 unconstrained
  // people): 30 participants / 150+ exclusions, every per-person check passes,
  // but 12 santas share 11 giftees -> impossible.
  const people = ids(30);
  const group = people.slice(0, 12);
  const targets = people.slice(12, 23); // 11 shared targets
  const exclusions = [];
  for (const s of group) {
    for (const g of people) {
      if (s === g || targets.includes(g)) continue;
      // exclusion is symmetric; s must not give to g (and g not to s)
      if (!exclusions.some((e) => (e.aId === g && e.bId === s))) exclusions.push({ aId: s, bId: g });
    }
  }
  assert.ok(exclusions.length >= 150, `expected many exclusions, got ${exclusions.length}`);
  const t0 = performance.now();
  const result = draw(people, exclusions, seeded(4));
  const ms = performance.now() - t0;
  assert.equal(result, null);
  assert.ok(ms < 500, `took ${ms.toFixed(0)} ms`);
});

test('feasible but tightly constrained large instance is solved quickly', () => {
  // Two sibling sets of 10 that may only gift across (plus 5 free people).
  const people = ids(25);
  const left = people.slice(0, 10);
  const right = people.slice(10, 20);
  const exclusions = [];
  for (let i = 0; i < left.length; i++) {
    for (let j = i + 1; j < left.length; j++) exclusions.push({ aId: left[i], bId: left[j] });
  }
  for (let i = 0; i < right.length; i++) {
    for (let j = i + 1; j < right.length; j++) exclusions.push({ aId: right[i], bId: right[j] });
  }
  for (let run = 0; run < 20; run++) {
    const t0 = performance.now();
    const result = draw(people, exclusions, seeded(777 + run));
    assert.ok(performance.now() - t0 < 500);
    assertDerangement(result, people);
    for (const { aId, bId } of exclusions) {
      assert.notEqual(result.get(aId), bId);
      assert.notEqual(result.get(bId), aId);
    }
  }
});

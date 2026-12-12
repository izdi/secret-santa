// Pure Secret Santa draw. No Worker globals so it can be unit-tested in Node.
//
// draw(participantIds, exclusionPairs, rng) -> Map<santaId, gifteeId> | null
//
// Rules:
//  - derangement: nobody draws themselves
//  - exclusions are symmetric: if {a,b} is excluded, a cannot draw b AND b cannot draw a
//  - returns null only when no valid assignment exists
//
// Strategy:
//  0. exact feasibility via a maximum bipartite matching (santas -> giftees).
//     This is polynomial, so infeasible inputs are rejected immediately instead
//     of sending the backtracking search into a factorial dead end.
//  1. rejection sampling on random permutations (uniform when it succeeds)
//  2. randomized backtracking with a node budget (feasible inputs only)
//  3. fallback: the (randomized) perfect matching from step 0

const MAX_REJECTION_ATTEMPTS = 5000;
const MAX_BACKTRACK_NODES = 200000;

/**
 * @param {string[]} participantIds
 * @param {Array<{aId:string,bId:string}|[string,string]>} exclusionPairs
 * @param {() => number} [rng] returns a float in [0,1); defaults to Math.random
 * @returns {Map<string,string>|null}
 */
export function draw(participantIds, exclusionPairs = [], rng = Math.random) {
  const ids = [...new Set(participantIds)];
  const n = ids.length;
  if (n < 2) return null; // a derangement needs at least 2 people

  const forbidden = buildForbidden(ids, exclusionPairs);

  // Quick infeasibility check: anyone who may draw nobody, or whom nobody may draw.
  for (const id of ids) {
    const canGive = ids.some((g) => g !== id && !forbidden.get(id).has(g));
    if (!canGive) return null;
    const canReceive = ids.some((s) => s !== id && !forbidden.get(s).has(id));
    if (!canReceive) return null;
  }

  // Phase 0: exact feasibility (Hall's condition) via maximum matching.
  const matching = perfectMatching(ids, forbidden, rng);
  if (!matching) return null;

  // Phase 1: rejection sampling on random permutations.
  const perm = ids.slice();
  for (let attempt = 0; attempt < MAX_REJECTION_ATTEMPTS; attempt++) {
    shuffle(perm, rng);
    if (isValid(ids, perm, forbidden)) {
      return toMap(ids, perm);
    }
  }

  // Phase 2: randomized backtracking search, bounded by a node budget.
  const found = backtrack(ids, forbidden, rng, MAX_BACKTRACK_NODES);
  if (found) return found;

  // Phase 3: the matching itself is a valid (randomized, not uniform) assignment.
  return matching;
}

/** Report whether a valid draw exists at all (no randomness needed). */
export function isDrawPossible(participantIds, exclusionPairs = []) {
  const ids = [...new Set(participantIds)];
  if (ids.length < 2) return false;
  const forbidden = buildForbidden(ids, exclusionPairs);
  return perfectMatching(ids, forbidden, () => 0.5) !== null;
}

function buildForbidden(ids, exclusionPairs) {
  const idSet = new Set(ids);
  const forbidden = new Map();
  for (const id of ids) forbidden.set(id, new Set([id]));
  for (const pair of exclusionPairs || []) {
    let a;
    let b;
    if (Array.isArray(pair)) [a, b] = pair;
    else if (pair && typeof pair === 'object') {
      a = pair.aId ?? pair.a;
      b = pair.bId ?? pair.b;
    }
    if (!idSet.has(a) || !idSet.has(b) || a === b) continue;
    forbidden.get(a).add(b);
    forbidden.get(b).add(a);
  }
  return forbidden;
}

function shuffle(arr, rng) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

function isValid(ids, perm, forbidden) {
  for (let i = 0; i < ids.length; i++) {
    if (forbidden.get(ids[i]).has(perm[i])) return false;
  }
  return true;
}

function toMap(ids, perm) {
  const m = new Map();
  for (let i = 0; i < ids.length; i++) m.set(ids[i], perm[i]);
  return m;
}

/**
 * Maximum bipartite matching (Kuhn's augmenting paths). Santas on the left,
 * giftees on the right, edge when the pair is allowed. O(n * edges), which for
 * n <= 100 is well under a millisecond. Returns a perfect matching as a Map or
 * null when none exists.
 */
function perfectMatching(ids, forbidden, rng) {
  const n = ids.length;
  const index = new Map(ids.map((id, i) => [id, i]));
  const adj = ids.map((santa) =>
    shuffle(
      ids.filter((g) => !forbidden.get(santa).has(g)).map((g) => index.get(g)),
      rng,
    ),
  );
  const santaOf = new Array(n).fill(-1); // giftee index -> santa index

  function augment(s, seen) {
    for (const g of adj[s]) {
      if (seen[g]) continue;
      seen[g] = true;
      if (santaOf[g] === -1 || augment(santaOf[g], seen)) {
        santaOf[g] = s;
        return true;
      }
    }
    return false;
  }

  const order = shuffle(ids.map((_, i) => i), rng);
  for (const s of order) {
    if (!augment(s, new Array(n).fill(false))) return null;
  }
  const result = new Map();
  for (let g = 0; g < n; g++) result.set(ids[santaOf[g]], ids[g]);
  return result;
}

function backtrack(ids, forbidden, rng, budget) {
  // Order santas by fewest options first (most constrained first) to prune quickly.
  const santas = ids.slice().sort((x, y) => forbidden.get(y).size - forbidden.get(x).size);
  const taken = new Set();
  const result = new Map();
  let nodes = 0;

  function step(i) {
    if (i === santas.length) return true;
    if (++nodes > budget) return false;
    const santa = santas[i];
    const options = shuffle(
      ids.filter((g) => !taken.has(g) && !forbidden.get(santa).has(g)),
      rng,
    );
    for (const giftee of options) {
      taken.add(giftee);
      result.set(santa, giftee);
      if (step(i + 1)) return true;
      taken.delete(giftee);
      result.delete(santa);
      if (nodes > budget) return false;
    }
    return false;
  }

  return step(0) ? result : null;
}

export { MAX_REJECTION_ATTEMPTS, MAX_BACKTRACK_NODES };

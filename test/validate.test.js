import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ValidationError, checkExclusionLoad, cleanText, nameKey, singleLine } from '../src/validate.js';

test('cleanText strips zero-width and bidi format characters and normalizes NFC', () => {
  assert.equal(singleLine('Alice​', 'Name', 40, true), 'Alice');
  assert.equal(singleLine('‮ecila', 'Name', 40, true), 'ecila');
  assert.equal(singleLine('Al﻿ice⁠', 'Name', 40, true), 'Alice');
  // e + combining acute -> precomposed é
  assert.equal(cleanText('Zoé'), 'Zoé');
});

test('zero-width joiner is kept in multi-line text (emoji sequences) but not in names', () => {
  const family = '\u{1F468}‍\u{1F469}‍\u{1F467}';
  assert.equal(cleanText(family), family);
  assert.equal(singleLine(`Bob‍`, 'Name', 40, true), 'Bob');
});

test('nameKey folds case beyond ASCII and collapses whitespace', () => {
  assert.equal(nameKey('ÉLODIE  Dupont'), 'élodie dupont');
  assert.equal(nameKey('alice'), nameKey('ALICE'));
  assert.equal(nameKey('ﬁona'), 'fiona'); // NFKC expands the ligature
});

test('checkExclusionLoad accepts common family setups', () => {
  const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
  // three couples in a group of six
  assert.doesNotThrow(() => checkExclusionLoad(ids, [
    { aId: 'a', bId: 'b' }, { aId: 'c', bId: 'd' }, { aId: 'e', bId: 'f' },
  ]));
  // one couple in a group of four
  assert.doesNotThrow(() => checkExclusionLoad(['a', 'b', 'c', 'd'], [{ aId: 'a', bId: 'b' }]));
  assert.doesNotThrow(() => checkExclusionLoad(ids, []));
});

test('checkExclusionLoad rejects sets that would reveal the draw', () => {
  const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
  // all 9 non-adjacent pairs of the cycle a-b-c-d-e-f: everybody has 2 options
  // and 9 > 7 pairs -> rejected with 422
  const pairs = [];
  for (let i = 0; i < 6; i++) {
    for (let j = i + 1; j < 6; j++) {
      if ((i + 1) % 6 !== j && (j + 1) % 6 !== i) pairs.push({ aId: ids[i], bId: ids[j] });
    }
  }
  assert.equal(pairs.length, 9);
  assert.throws(() => checkExclusionLoad(ids, pairs), (e) => e instanceof ValidationError && e.status === 422);
  // someone left with a single option
  assert.throws(() => checkExclusionLoad(['a', 'b', 'c', 'd'], [{ aId: 'a', bId: 'b' }, { aId: 'a', bId: 'c' }]),
    (e) => e instanceof ValidationError && e.status === 422);
  // 3 people: any exclusion makes the draw impossible
  assert.throws(() => checkExclusionLoad(['a', 'b', 'c'], [{ aId: 'a', bId: 'b' }]), ValidationError);
});

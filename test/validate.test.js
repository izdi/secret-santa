import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ValidationError,
  checkExclusionLoad,
  cleanText,
  contentDisposition,
  detectFileType,
  nameKey,
  optionalEmail,
  optionalFutureDate,
  optionalHttpUrl,
  requiredEmail,
  sanitizeFileName,
  singleLine,
  todayUtc,
  treeGiftsPayload,
  wrapStyle,
} from '../src/validate.js';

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

test('optionalEmail trims, lower-cases and rejects things that are not addresses', () => {
  assert.equal(optionalEmail(undefined), null);
  assert.equal(optionalEmail(null), null);
  assert.equal(optionalEmail(''), null);
  assert.equal(optionalEmail('   '), null);
  assert.equal(optionalEmail('  Santa@Example.COM '), 'santa@example.com');
  assert.equal(optionalEmail('first.last+tag@sub.example.org'), 'first.last+tag@sub.example.org');
  for (const bad of ['santa', 'santa@', '@example.com', 'santa@example', 'san ta@example.com', 'a@b@c.com']) {
    assert.throws(() => optionalEmail(bad), (e) => e instanceof ValidationError && e.status === 400, bad);
  }
  assert.throws(() => optionalEmail(`${'a'.repeat(250)}@example.com`), ValidationError);
  assert.throws(() => optionalEmail(42), ValidationError);
});

test('optionalFutureDate accepts today or later (UTC) and rejects the past', () => {
  const today = '2026-12-12';
  assert.equal(optionalFutureDate(undefined, 'Draw date', today), null);
  assert.equal(optionalFutureDate('', 'Draw date', today), null);
  assert.equal(optionalFutureDate('2026-12-12', 'Draw date', today), '2026-12-12');
  assert.equal(optionalFutureDate('2026-12-24', 'Draw date', today), '2026-12-24');
  assert.throws(() => optionalFutureDate('2026-12-11', 'Draw date', today), /cannot be in the past/);
  assert.throws(() => optionalFutureDate('2026-13-01', 'Draw date', today), /month is invalid/);
  assert.throws(() => optionalFutureDate('24/12/2026', 'Draw date', today), /YYYY-MM-DD/);
  // default `today` is the real UTC date
  assert.equal(optionalFutureDate(todayUtc()), todayUtc());
  assert.throws(() => optionalFutureDate('2000-01-01'), /cannot be in the past/);
});

test('requiredEmail rejects missing values and keeps optionalEmail rules', () => {
  assert.equal(requiredEmail('  Ana@Example.TEST '), 'ana@example.test');
  for (const v of [undefined, null, '', '   ']) {
    assert.throws(() => requiredEmail(v, 'Email', 'Please add your email'), (e) => e.status === 400 && /Please add your email/.test(e.message));
  }
  assert.throws(() => requiredEmail('not-an-email'), /does not look like an email/);
});

test('wrapStyle defaults to crimson and rejects unknown themes', () => {
  assert.equal(wrapStyle(undefined), 'crimson');
  assert.equal(wrapStyle(null), 'crimson');
  assert.equal(wrapStyle(''), 'crimson');
  assert.equal(wrapStyle('  EMERALD '), 'emerald');
  assert.equal(wrapStyle('midnight'), 'midnight');
  assert.equal(wrapStyle('gold'), 'gold');
  assert.throws(() => wrapStyle('rainbow'), (e) => e instanceof ValidationError && e.status === 400);
  assert.throws(() => wrapStyle(123), ValidationError);
});

test('optionalHttpUrl allows only http(s) URLs and rejects unsafe schemes', () => {
  assert.equal(optionalHttpUrl(undefined), null);
  assert.equal(optionalHttpUrl(''), null);
  assert.equal(optionalHttpUrl('   '), null);
  assert.equal(optionalHttpUrl('  https://example.com/gift?id=1  '), 'https://example.com/gift?id=1');
  assert.equal(optionalHttpUrl('http://example.org/voucher'), 'http://example.org/voucher');
  for (const bad of ['javascript:alert(1)', 'data:text/html,hi', 'ftp://example.com/file', 'not a url', 'example.com/no-scheme']) {
    assert.throws(() => optionalHttpUrl(bad), (e) => e instanceof ValidationError && e.status === 400, bad);
  }
});

test('treeGiftsPayload validates 1..8 standalone gifts and optional sender/code/url', () => {
  const out = treeGiftsPayload([
    {
      recipientName: '  Nina  ',
      senderName: 'Santa',
      title: 'Cozy surprise',
      message: 'Merry Christmas!',
      giftCode: 'XMAS-2026-9999',
      giftUrl: 'https://example.com/voucher',
      wrapStyle: 'emerald',
    },
    {
      recipientName: 'Alex',
      message: 'Enjoy!',
    },
  ]);
  assert.equal(out.length, 2);
  assert.equal(out[0].recipientName, 'Nina');
  assert.equal(out[0].senderName, 'Santa');
  assert.equal(out[0].giftCode, 'XMAS-2026-9999');
  assert.equal(out[0].giftUrl, 'https://example.com/voucher');
  assert.equal(out[0].wrapStyle, 'emerald');
  assert.equal(out[1].senderName, null);
  assert.equal(out[1].wrapStyle, 'crimson');

  assert.throws(() => treeGiftsPayload([]), ValidationError);
  assert.throws(() => treeGiftsPayload(Array.from({ length: 9 }, (_, i) => ({ recipientName: `P${i}`, message: 'Hi' }))), ValidationError);
  assert.throws(() => treeGiftsPayload([{ recipientName: '', message: 'Hi' }]), ValidationError);
  assert.throws(() => treeGiftsPayload([{ recipientName: 'Nina', message: 'Hi', giftUrl: 'javascript:alert(1)' }]), ValidationError);
  // Message can be empty when a PDF/image file is attached for that gift index
  const pdfOnly = treeGiftsPayload([{ recipientName: 'Nina', message: '' }], { fileIndices: new Set([0]) });
  assert.equal(pdfOnly[0].message, '');
});

test('detectFileType checks magic bytes and rejects HTML/SVG/unknown', () => {
  const pdf = new TextEncoder().encode('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n');
  assert.equal(detectFileType(pdf), 'application/pdf');
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
  assert.equal(detectFileType(png), 'image/png');
  const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
  assert.equal(detectFileType(jpg), 'image/jpeg');
  const webp = new TextEncoder().encode('RIFF\x00\x00\x00\x00WEBPextra');
  assert.equal(detectFileType(webp), 'image/webp');
  assert.equal(detectFileType(new TextEncoder().encode('<html><script>alert(1)</script></html>')), null);
  assert.equal(detectFileType(new TextEncoder().encode('<svg onload="alert(1)"></svg>')), null);
});

test('sanitizeFileName and contentDisposition handle Unicode names safely', () => {
  assert.equal(sanitizeFileName('../../Подарок "СПА".PDF', 'application/pdf'), 'Подарок СПА.pdf');
  assert.equal(sanitizeFileName('evil.html', 'application/pdf'), 'evil.pdf');
  assert.equal(sanitizeFileName('', 'application/pdf'), 'gift-voucher.pdf');
  const cdInline = contentDisposition('Подарок.pdf', { download: false });
  assert.match(cdInline, /^inline; filename="[^"]+"; filename\*=UTF-8''/);
  const cdDownload = contentDisposition('voucher.pdf', { download: true });
  assert.match(cdDownload, /^attachment; filename="voucher\.pdf"/);
});

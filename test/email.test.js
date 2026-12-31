import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  autoDrawCancelledEmail,
  drawEmail,
  drawSummaryEmail,
  emailEnabled,
  escapeHtml,
  formatDate,
  giftEmail,
  giftLink,
  organizerEmail,
  sendMail,
  welcomeEmail,
} from '../src/email.js';

const base = 'https://example.test/secret-santa';
const group = { id: 'abc123def4', name: 'Office <Elves> & "Friends"', draw_at: '2026-12-24' };
const token = 'tok_' + 'x'.repeat(39);

test('emailEnabled needs the binding and both vars', () => {
  const EMAIL = { send: async () => {} };
  assert.equal(emailEnabled({ EMAIL, EMAIL_FROM: 'S <s@example.test>', PUBLIC_URL: base }), true);
  assert.equal(emailEnabled({ EMAIL_FROM: 'S <s@example.test>', PUBLIC_URL: base }), false);
  assert.equal(emailEnabled({ EMAIL, PUBLIC_URL: base }), false);
  assert.equal(emailEnabled({ EMAIL, EMAIL_FROM: 'S <s@example.test>' }), false);
  assert.equal(emailEnabled(undefined), false);
});

test('escapeHtml and formatDate', () => {
  assert.equal(escapeHtml(`<a href="x">Tom & Jerry's</a>`), '&lt;a href=&quot;x&quot;&gt;Tom &amp; Jerry&#39;s&lt;/a&gt;');
  assert.equal(formatDate('2026-12-24'), 'Thu, 24 December 2026');
  assert.equal(formatDate('2026-12-12'), 'Sat, 12 December 2026');
  assert.equal(formatDate(null), '');
});

test('organizer email carries the organizer link and the join link, escaped in HTML', () => {
  const adminToken = 'adm_' + 'y'.repeat(39);
  const m = organizerEmail({ base, group, adminToken });
  assert.equal(m.subject, 'Your Secret Santa group is ready: Office <Elves> & "Friends"');
  assert.match(m.text, new RegExp(`${base}/g/abc123def4/admin/${adminToken}`));
  assert.match(m.text, new RegExp(`${base}/g/abc123def4\\n`));
  assert.match(m.text, /Thu, 24 December 2026/);
  assert.match(m.html, new RegExp(`href="${base}/g/abc123def4/admin/${adminToken}"`));
  assert.match(m.html, new RegExp(`href="${base}/g/abc123def4"`));
  // user content is escaped in HTML, verbatim in text
  assert.ok(!m.html.includes('<Elves>'));
  assert.ok(m.html.includes('Office &lt;Elves&gt; &amp; &quot;Friends&quot;'));
  assert.ok(m.text.includes('Office <Elves> & "Friends"'));
  assert.match(m.text, /You get this because you joined Office <Elves> & "Friends" on Secret Santa\. Links are private, do not forward them\./);
  assert.match(m.html, /<!DOCTYPE html>/);
});

test('welcome email has the personal link and mentions the draw date or manual draw', () => {
  const participant = { id: 'p1', name: '<b>Alice</b>' };
  const m = welcomeEmail({ base, group, participant, token });
  assert.equal(m.subject, 'You\'re in: Office <Elves> & "Friends"');
  assert.match(m.text, new RegExp(`${base}/g/abc123def4/p/${token}`));
  assert.match(m.html, new RegExp(`href="${base}/g/abc123def4/p/${token}"`));
  assert.match(m.text, /Names will be drawn on Thu, 24 December 2026/);
  assert.ok(m.html.includes('&lt;b&gt;Alice&lt;/b&gt;'));
  assert.ok(!m.html.includes('<b>Alice</b>'));

  const manual = welcomeEmail({ base, group: { ...group, draw_at: null }, participant, token });
  assert.match(manual.text, /The organizer will draw names; we will email you when it happens\./);
});

test('draw email links to the envelope and never names anyone else', () => {
  const participant = { id: 'p1', name: 'Bob' };
  const m = drawEmail({ base, group, participant, token });
  assert.equal(m.subject, 'Names are drawn: Office <Elves> & "Friends"');
  assert.match(m.text, /Open your envelope to see who you are gifting:/);
  assert.match(m.text, new RegExp(`${base}/g/abc123def4/p/${token}`));
  assert.match(m.html, new RegExp(`href="${base}/g/abc123def4/p/${token}"`));
  // only the recipient's own name appears
  assert.ok(!/Alice|Carol|giftee:/i.test(m.text));
});

test('organizer summary and cancellation emails', () => {
  const s = drawSummaryEmail({ group, emailed: 2, total: 3 });
  assert.match(s.text, /Names are drawn for "Office <Elves> & "Friends""\. 2 of 3 people were emailed\./);
  const all = drawSummaryEmail({ group, emailed: 3, total: 3 });
  assert.match(all.text, /3 of 3 people were emailed/);
  const c = autoDrawCancelledEmail({ group, reason: 'Everyone must keep at least two people they could draw' });
  assert.equal(c.subject, 'We couldn\'t draw names for Office <Elves> & "Friends"');
  assert.match(c.text, /because of the exclusions: Everyone must keep at least two people/);
  assert.match(c.text, /automatic draw has been switched off/);
});

test('gift email carries the 3D gift unwrap link, escapes user content, and keeps Santa anonymous', () => {
  const giftToken = 'gft_' + 'z'.repeat(39);
  const giftee = { id: 'p2', name: 'Nina <3' };
  const expectedUrl = `${base}/g/abc123def4/gift/${giftToken}`;
  assert.equal(giftLink(base, group.id, giftToken), expectedUrl);

  const m = giftEmail({ base, group, giftee, giftToken, title: 'Warm <socks> & cocoa' });
  assert.equal(m.subject, 'Your Secret Santa sent you a gift: Office <Elves> & "Friends"');
  assert.match(m.text, /Hi Nina <3!/);
  assert.match(m.text, /Gift tag: "Warm <socks> & cocoa"/);
  assert.match(m.text, new RegExp(expectedUrl));
  assert.match(m.html, new RegExp(`href="${expectedUrl}"`));
  assert.match(m.html, /Unwrap my gift/);
  assert.ok(!m.html.includes('Nina <3'));
  assert.ok(m.html.includes('Nina &lt;3'));
  assert.ok(m.html.includes('Warm &lt;socks&gt; &amp; cocoa'));
  assert.ok(!m.html.includes('<socks>'));

  const untitled = giftEmail({ base, group, giftee: { id: 'p3', name: 'Bob' }, giftToken, title: null });
  assert.ok(!untitled.text.includes('Gift tag:'));
});

test('sendMail returns true on success, false (never throws) on failure, and is a no-op when disabled', async () => {
  const sent = [];
  const okEnv = { EMAIL: { send: async (m) => { sent.push(m); } }, EMAIL_FROM: 'Santa <s@example.test>', PUBLIC_URL: base };
  assert.equal(await sendMail(okEnv, { to: 'a@example.test', subject: 'Hi', text: 't', html: '<p>t</p>' }), true);
  assert.deepEqual(sent[0], { to: 'a@example.test', from: 'Santa <s@example.test>', subject: 'Hi', text: 't', html: '<p>t</p>' });

  const errors = [];
  const origError = console.error;
  console.error = (...args) => errors.push(args.join(' '));
  try {
    const failing = { ...okEnv, EMAIL: { send: async () => { throw Object.assign(new Error('nope'), { code: 'E_DAILY_LIMIT_EXCEEDED' }); } } };
    assert.equal(await sendMail(failing, { to: 'a@example.test', subject: 'Hi', text: 't', html: 'h' }), false);
    assert.match(errors[0], /E_DAILY_LIMIT_EXCEEDED/);
    assert.match(errors[0], /a\*\*\*@example\.test/);
    assert.ok(!errors[0].includes('a@example.test'));
  } finally {
    console.error = origError;
  }
  assert.equal(await sendMail({}, { to: 'a@example.test', subject: 'Hi', text: 't' }), false);
  assert.equal(await sendMail(okEnv, { to: null, subject: 'Hi', text: 't' }), false);
});

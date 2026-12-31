// Secret Santa Worker: /api/* is handled here, everything else is served from
// the static assets binding (SPA fallback configured in wrangler.jsonc).
// Optionally mounted under a path prefix, see basePath() at the bottom.

import * as db from './db.js';
import { randomId, randomToken, sha256Hex, timingSafeEqual } from './crypto.js';
import { draw } from './draw.js';
import * as mail from './email.js';
import {
  FILE_EXTENSIONS,
  LIMITS,
  ValidationError,
  checkExclusionLoad,
  contentDisposition,
  exclusionPairs,
  isGroupId,
  isParticipantId,
  isToken,
  nameKey,
  optionalDate,
  optionalEmail,
  optionalHttpUrl,
  requiredEmail,
  optionalFutureDate,
  optionalText,
  readJsonBody,
  requiredText,
  singleLine,
  todayUtc,
  treeGiftsPayload,
  validateUploadedFile,
  wrapStyle,
} from './validate.js';

const PARTICIPANT_ID_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

const DEFAULT_RETENTION_DAYS = 90;
const UNIQUE_RE = /UNIQUE|PRIMARY KEY|constraint/i;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const API_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: API_HEADERS });
}

function noContent() {
  return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
}

function error(status, message) {
  return json({ error: message }, status);
}

/**
 * Run work after the response is sent (emails). Falls back to awaiting when
 * there is no execution context (unit tests).
 */
function background(ctx, promise) {
  const guarded = Promise.resolve(promise).catch((e) => console.error('Background task failed', e));
  if (ctx && typeof ctx.waitUntil === 'function') {
    ctx.waitUntil(guarded);
    return Promise.resolve();
  }
  return guarded;
}

// ---------- serializers (never expose hashes / giftee ids where not allowed) ----------

function publicGroup(env, g, extra = {}) {
  return {
    id: g.id,
    name: g.name,
    budget: g.budget ?? null,
    exchangeDate: g.exchange_date ?? null,
    description: g.description ?? null,
    status: g.status,
    createdAt: g.created_at,
    drawnAt: g.drawn_at ?? null,
    drawDate: g.draw_at ?? null,
    emailEnabled: mail.emailEnabled(env),
    ...extra,
  };
}

/** The participant's own record (includes their email). */
function meView(p) {
  return { id: p.id, name: p.name, wishlist: p.wishlist ?? null, email: p.email ?? null };
}

/** What a santa may see about their giftee: name, wishlist, and whether email is set (never the address). */
function gifteeView(p) {
  return { id: p.id, name: p.name, wishlist: p.wishlist ?? null, hasEmail: Boolean(p.email) };
}

function messageView(m) {
  return { id: m.id, fromRole: m.from_role, body: m.body, createdAt: m.created_at };
}

function fileMetaView(g) {
  if (!g || !g.file_key) return null;
  return {
    name: g.file_name || 'gift',
    type: g.file_type || 'application/octet-stream',
    size: Number(g.file_size || 0),
  };
}

function sentGiftView(g) {
  return {
    id: g.id,
    title: g.title ?? null,
    message: g.message,
    giftUrl: g.gift_url ?? null,
    wrapStyle: g.wrap_style || 'crimson',
    file: fileMetaView(g),
    createdAt: g.created_at,
    updatedAt: g.updated_at,
    emailedAt: g.emailed_at ?? null,
    openedAt: g.opened_at ?? null,
  };
}

function receivedGiftSummaryView(g) {
  return {
    id: g.id,
    wrapStyle: g.wrap_style || 'crimson',
    createdAt: g.created_at,
    updatedAt: g.updated_at,
    openedAt: g.opened_at ?? null,
  };
}

function giftRevealView(g, recipientName) {
  return {
    id: g.id,
    recipientName,
    title: g.title ?? null,
    message: g.message,
    giftUrl: g.gift_url ?? null,
    wrapStyle: g.wrap_style || 'crimson',
    file: fileMetaView(g),
    createdAt: g.created_at,
    updatedAt: g.updated_at,
    openedAt: g.opened_at ?? null,
  };
}

function treeView(t) {
  return {
    id: t.id,
    title: t.title,
    subtitle: t.subtitle ?? null,
    createdAt: t.created_at,
    updatedAt: t.updated_at,
  };
}

function treeGiftView(g) {
  return {
    id: g.id,
    position: Number(g.position),
    recipientName: g.recipient_name,
    senderName: g.sender_name ?? null,
    title: g.title ?? null,
    message: g.message,
    giftCode: g.gift_code ?? null,
    giftUrl: g.gift_url ?? null,
    wrapStyle: g.wrap_style || 'crimson',
    file: fileMetaView(g),
    createdAt: g.created_at,
    updatedAt: g.updated_at,
    openedAt: g.opened_at ?? null,
  };
}

// ---------- auth ----------

function bearer(request) {
  const h = request.headers.get('authorization') || '';
  const m = /^Bearer\s+(\S+)$/i.exec(h.trim());
  return m ? m[1] : null;
}

/** For browser-navigable / QR-scannable file downloads, also accept ?t=<token>. */
function bearerOrQuery(request) {
  const b = bearer(request);
  if (b) return b;
  const t = new URL(request.url).searchParams.get('t');
  return t ? t.trim() : null;
}

function filesEnabled(env) {
  return Boolean(env && env.FILES && typeof env.FILES.put === 'function' && typeof env.FILES.get === 'function');
}

async function deleteR2Files(env, keys) {
  if (!filesEnabled(env) || !Array.isArray(keys)) return;
  const uniq = [...new Set(keys.filter(Boolean))];
  if (!uniq.length) return;
  await Promise.allSettled(uniq.map((k) => env.FILES.delete(k)));
}

async function uploadGiftFile(env, keyPrefix, file, label = 'Gift file') {
  if (!filesEnabled(env)) {
    throw new HttpError(503, 'File uploads are not enabled on this server');
  }
  const { bytes, mimeType, fileName, size } = await validateUploadedFile(file, label);
  const ext = FILE_EXTENSIONS[mimeType] || '';
  const key = `${keyPrefix}/${randomId(16, PARTICIPANT_ID_ALPHABET)}${ext}`;
  await env.FILES.put(key, bytes, { httpMetadata: { contentType: mimeType } });
  return { fileKey: key, fileName, fileType: mimeType, fileSize: size };
}

/**
 * Accepts either standard application/json or multipart/form-data containing a
 * JSON `payload` string plus binary File fields (`file`, `file_0`, ..., `file_7`).
 */
async function readPayloadAndFiles(request) {
  const ct = (request.headers.get('content-type') || '').toLowerCase();
  if (!ct.includes('multipart/form-data')) {
    return { body: await readJsonBody(request), files: new Map() };
  }
  let form;
  try {
    form = await request.formData();
  } catch {
    throw new ValidationError('Invalid multipart upload');
  }
  const rawPayload = form.get('payload');
  let body = {};
  if (typeof rawPayload === 'string' && rawPayload.trim() !== '') {
    if (new TextEncoder().encode(rawPayload).length > LIMITS.bodyBytes) {
      throw new ValidationError('Request payload too large', 413);
    }
    try {
      body = JSON.parse(rawPayload);
    } catch {
      throw new ValidationError('Invalid JSON payload');
    }
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
      throw new ValidationError('Payload must be a JSON object');
    }
  }
  const files = new Map();
  for (const [k, v] of form.entries()) {
    if (k === 'payload') continue;
    if (v && typeof v === 'object' && typeof v.arrayBuffer === 'function' && Number(v.size) > 0) {
      files.set(k, v);
    }
  }
  return { body, files };
}

async function serveStoredFile(request, env, record) {
  if (!record || !record.file_key) throw new HttpError(404, 'No file attached to this gift');
  if (!filesEnabled(env)) throw new HttpError(503, 'File storage is unavailable');
  const obj = await env.FILES.get(record.file_key);
  if (!obj) throw new HttpError(404, 'Attached file could not be found');
  const download = new URL(request.url).searchParams.get('download') === '1';
  const mime = record.file_type || obj.httpMetadata?.contentType || 'application/octet-stream';
  const headers = new Headers({
    'Content-Type': mime,
    'Content-Disposition': contentDisposition(record.file_name || 'gift', { download }),
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cache-Control': 'private, no-store',
  });
  if (record.file_size) headers.set('Content-Length', String(record.file_size));
  return new Response(obj.body, { status: 200, headers });
}

async function requireAdmin(request, group) {
  const token = bearer(request);
  if (!token || !isToken(token)) throw new HttpError(401, 'Organizer link required');
  const hash = await sha256Hex(token);
  if (!timingSafeEqual(hash, group.admin_token_hash)) {
    throw new HttpError(403, 'This organizer link is not valid for this group');
  }
}

async function requireParticipant(request, env, group) {
  const token = bearer(request);
  if (!token || !isToken(token)) throw new HttpError(401, 'Personal link required');
  const hash = await sha256Hex(token);
  const p = await db.getParticipantByTokenHash(env.DB, group.id, hash);
  // Either the join-time token or the fresh token from the draw email.
  const ok = p && (timingSafeEqual(hash, p.token_hash) || timingSafeEqual(hash, p.email_token_hash || ''));
  if (!ok) throw new HttpError(403, 'This personal link is not valid for this group');
  return p;
}

async function loadGroup(env, id) {
  if (!isGroupId(id)) throw new HttpError(404, 'Group not found');
  const g = await db.getGroup(env.DB, id);
  if (!g) throw new HttpError(404, 'Group not found');
  return g;
}

// ---------- rate limiting (Cloudflare Rate Limiting bindings, optional) ----------

function clientIp(request) {
  return request.headers.get('cf-connecting-ip') || 'unknown';
}

/** No-op when the binding is absent (e.g. unit tests); 429 when the limit is hit. */
async function enforceRateLimit(limiter, key) {
  if (!limiter || typeof limiter.limit !== 'function') return;
  const { success } = await limiter.limit({ key });
  if (!success) throw new HttpError(429, 'Too many requests from your network; please wait a minute and try again');
}

// ---------- handlers ----------

function getConfig(env) {
  return json({ emailEnabled: mail.emailEnabled(env), filesEnabled: filesEnabled(env) });
}

async function createGroup(request, env, ctx) {
  await enforceRateLimit(env.CREATE_LIMITER, clientIp(request));
  const body = await readJsonBody(request);
  const name = singleLine(body.name, 'Group name', LIMITS.groupName, true);
  const budget = singleLine(body.budget, 'Budget', LIMITS.budget);
  const exchangeDate = optionalDate(body.exchangeDate, 'Exchange date');
  const description = optionalText(body.description, 'Description', LIMITS.description);
  const organizerEmail = mail.emailEnabled(env)
    ? requiredEmail(body.organizerEmail, 'Your email', 'Please add your email so we can send you the organizer link')
    : optionalEmail(body.organizerEmail, 'Your email');
  const drawAt = optionalFutureDate(body.drawDate, 'Draw date');

  const adminToken = randomToken();
  const adminTokenHash = await sha256Hex(adminToken);

  // Retry a few times on the (astronomically unlikely) id collision.
  let group = null;
  for (let i = 0; i < 5 && !group; i++) {
    const id = randomId(10);
    try {
      group = await db.createGroup(env.DB, {
        id,
        name,
        budget,
        exchangeDate,
        description,
        adminTokenHash,
        createdAt: db.nowIso(),
        organizerEmail,
        drawAt,
      });
    } catch (e) {
      if (!UNIQUE_RE.test(String(e?.message))) throw e;
    }
  }
  if (!group) throw new HttpError(500, 'Could not allocate a group id, please retry');
  if (organizerEmail && mail.emailEnabled(env)) {
    const msg = mail.organizerEmail({ base: mail.publicUrl(env), group, adminToken });
    await background(ctx, mail.sendMail(env, { to: organizerEmail, ...msg }));
  }
  return json({ group: publicGroup(env, group), adminToken }, 201);
}

async function getGroupPublic(env, group) {
  const [participants, exclusionCount] = await Promise.all([
    db.listParticipantsPublic(env.DB, group.id),
    db.countExclusions(env.DB, group.id),
  ]);
  return json({
    group: publicGroup(env, group, { participantCount: participants.length, exclusionCount }),
    participants: participants.map((p) => ({ id: p.id, name: p.name })),
  });
}

const NAME_TAKEN = 'Someone with that name already joined; add a last initial';

async function joinGroup(request, env, group, ctx) {
  if (group.status !== 'open') throw new HttpError(409, 'The draw is done; joining is closed');
  await enforceRateLimit(env.JOIN_LIMITER, `${group.id}:${clientIp(request)}`);
  const body = await readJsonBody(request);
  const name = singleLine(body.name, 'Name', LIMITS.participantName, true);
  const wishlist = optionalText(body.wishlist, 'Wishlist', LIMITS.wishlist);
  const email = mail.emailEnabled(env)
    ? requiredEmail(body.email, 'Email', 'Please add your email so we can tell you who you got')
    : optionalEmail(body.email, 'Email');
  const key = nameKey(name);

  const count = await db.countParticipants(env.DB, group.id);
  if (count >= LIMITS.maxParticipants) {
    throw new HttpError(409, `This group is full (${LIMITS.maxParticipants} people)`);
  }
  // Friendly pre-check; the UNIQUE index on (group_id, name_key) is the real guard.
  if (await db.findParticipantByNameKey(env.DB, group.id, key)) throw new HttpError(409, NAME_TAKEN);

  const token = randomToken();
  const tokenHash = await sha256Hex(token);
  let participant;
  try {
    participant = await db.createParticipant(env.DB, {
      id: randomId(16, PARTICIPANT_ID_ALPHABET),
      groupId: group.id,
      name,
      nameKey: key,
      wishlist,
      tokenHash,
      createdAt: db.nowIso(),
      email,
    });
  } catch (e) {
    if (UNIQUE_RE.test(String(e?.message))) throw new HttpError(409, NAME_TAKEN);
    throw e;
  }
  // The insert is conditional on the group still being open (draw raced us).
  if (!participant) throw new HttpError(409, 'The draw just happened; joining is closed');
  if (email && mail.emailEnabled(env)) {
    const msg = mail.welcomeEmail({ base: mail.publicUrl(env), group, participant, token });
    await background(ctx, mail.sendMail(env, { to: email, ...msg }));
  }
  return json({ participant: meView(participant), token }, 201);
}

async function adminView(env, group) {
  const [participants, exclusions] = await Promise.all([
    db.listParticipantsAdmin(env.DB, group.id),
    db.getExclusions(env.DB, group.id),
  ]);
  return json({
    group: publicGroup(env, group, {
      participantCount: participants.length,
      organizerEmail: group.organizer_email ?? null,
    }),
    participants: participants.map((p) => ({
      id: p.id,
      name: p.name,
      wishlist: p.wishlist ?? null,
      email: p.email ?? null,
      notifiedAt: p.notified_at ?? null,
      createdAt: p.created_at,
    })),
    exclusions,
  });
}

async function patchGroup(request, env, group) {
  const body = await readJsonBody(request);
  const fields = {};
  if ('name' in body) fields.name = singleLine(body.name, 'Group name', LIMITS.groupName, true);
  if ('budget' in body) fields.budget = singleLine(body.budget, 'Budget', LIMITS.budget);
  if ('exchangeDate' in body) fields.exchange_date = optionalDate(body.exchangeDate, 'Exchange date');
  if ('description' in body) {
    fields.description = optionalText(body.description, 'Description', LIMITS.description);
  }
  if ('organizerEmail' in body) {
    fields.organizer_email = mail.emailEnabled(env)
      ? requiredEmail(body.organizerEmail, 'Your email', 'Your email cannot be empty')
      : optionalEmail(body.organizerEmail, 'Your email');
  }
  if ('drawDate' in body) {
    if (group.status !== 'open') throw new HttpError(409, 'Names are already drawn; reset the draw to schedule a new one');
    fields.draw_at = optionalFutureDate(body.drawDate, 'Draw date');
  }
  if (Object.keys(fields).length === 0) throw new HttpError(400, 'Nothing to update');
  const updated = await db.updateGroup(env.DB, group.id, fields);
  return json({ group: publicGroup(env, updated, { organizerEmail: updated.organizer_email ?? null }) });
}

async function removeParticipant(env, group, pid) {
  if (group.status !== 'open') throw new HttpError(409, 'Reset the draw before removing people');
  if (!isParticipantId(pid)) throw new HttpError(404, 'Participant not found');
  const p = await db.getParticipantById(env.DB, group.id, pid);
  if (!p) throw new HttpError(404, 'Participant not found');
  const fileKeys = await db.listParticipantGiftFileKeys(env.DB, group.id, pid);
  await db.deleteParticipant(env.DB, group.id, pid);
  await deleteR2Files(env, fileKeys);
  return noContent();
}

async function putExclusions(request, env, group) {
  if (group.status !== 'open') throw new HttpError(409, 'Reset the draw before changing exclusions');
  const body = await readJsonBody(request);
  const ids = await db.listParticipantIds(env.DB, group.id);
  const pairs = exclusionPairs(body.exclusions, new Set(ids));
  // Keep the draw secret: refuse sets that leave someone with < 2 options or
  // exclude more than half of all pairs (422).
  checkExclusionLoad(ids, pairs);
  const exclusions = await db.replaceExclusions(env.DB, group.id, pairs);
  return json({ exclusions });
}

/**
 * The draw itself, shared by the organizer's button and the hourly cron.
 * Throws HttpError 409 (not open / too few people / set changed while drawing)
 * or a 422 (ValidationError from checkExclusionLoad, or HttpError when the
 * exclusions make a draw impossible). Returns the updated group row.
 */
async function performDraw(env, group, participantIds, exclusions) {
  if (group.status !== 'open') throw new HttpError(409, 'Names have already been drawn');
  if (participantIds.length < 3) throw new HttpError(409, 'At least 3 participants are needed to draw');
  // Participants may have left since the exclusions were saved: re-check the load.
  checkExclusionLoad(participantIds, exclusions);
  const assignments = draw(participantIds, exclusions);
  if (!assignments) {
    throw new HttpError(422, 'These exclusions make a draw impossible; remove some and try again');
  }
  const { ok, group: updated } = await db.applyDraw(env.DB, group.id, assignments, db.nowIso());
  if (!ok) {
    if (updated && updated.status === 'drawn') throw new HttpError(409, 'Names have already been drawn');
    throw new HttpError(409, 'Participants changed while drawing; please check the list and draw again');
  }
  return updated;
}

/**
 * After a draw: email every participant who left an address a fresh personal
 * link (new token, hash stored in email_token_hash), then tell the organizer
 * how many were reached. Nothing here reveals who drew whom. Never throws.
 */
async function notifyDraw(env, group) {
  if (!mail.emailEnabled(env)) return;
  try {
    // The group may have been reset in the meantime; then there is nothing to announce.
    const fresh = await db.getGroup(env.DB, group.id);
    if (!fresh || fresh.status !== 'drawn') return;
    const base = mail.publicUrl(env);
    const [recipients, total] = await Promise.all([
      db.listParticipantsWithEmail(env.DB, fresh.id),
      db.countParticipants(env.DB, fresh.id),
    ]);
    let emailed = 0;
    for (const p of recipients) {
      const token = randomToken();
      await db.setEmailTokenHash(env.DB, fresh.id, p.id, await sha256Hex(token));
      const msg = mail.drawEmail({ base, group: fresh, participant: p, token });
      if (await mail.sendMail(env, { to: p.email, ...msg })) {
        emailed++;
        await db.markNotified(env.DB, fresh.id, p.id, db.nowIso());
      }
    }
    if (fresh.organizer_email) {
      const msg = mail.drawSummaryEmail({ group: fresh, emailed, total });
      await mail.sendMail(env, { to: fresh.organizer_email, ...msg });
    }
    console.log(`Draw notifications for group ${fresh.id}: ${emailed} of ${total} emailed`);
  } catch (e) {
    console.error(`Draw notifications for group ${group.id} failed`, e);
  }
}

async function drawNames(env, group, ctx) {
  const [ids, exclusions] = await Promise.all([
    db.listParticipantIds(env.DB, group.id),
    db.getExclusions(env.DB, group.id),
  ]);
  const updated = await performDraw(env, group, ids, exclusions);
  await background(ctx, notifyDraw(env, updated));
  return json({ group: publicGroup(env, updated) });
}

async function resetDraw(env, group) {
  const fileKeys = await db.listGroupGiftFileKeys(env.DB, group.id);
  const updated = await db.resetDraw(env.DB, group.id);
  await deleteR2Files(env, fileKeys);
  return json({ group: publicGroup(env, updated) });
}

async function deleteGroup(env, group) {
  const fileKeys = await db.listGroupGiftFileKeys(env.DB, group.id);
  await db.deleteGroup(env.DB, group.id);
  await deleteR2Files(env, fileKeys);
  return noContent();
}

async function me(env, group, p) {
  let giftee = null;
  let sentGift = null;
  let receivedGift = null;
  if (group.status === 'drawn') {
    const [g, sent, received] = await Promise.all([
      p.giftee_id ? db.getParticipantById(env.DB, group.id, p.giftee_id) : null,
      db.getGiftBySanta(env.DB, group.id, p.id),
      db.getGiftByGiftee(env.DB, group.id, p.id),
    ]);
    if (g) giftee = gifteeView(g);
    if (sent) sentGift = sentGiftView(sent);
    if (received) receivedGift = receivedGiftSummaryView(received);
  }
  const exclusionCount = await db.countExclusions(env.DB, group.id);
  return json({
    group: publicGroup(env, group, { exclusionCount }),
    me: meView(p),
    giftee,
    sentGift,
    receivedGift,
  });
}

async function patchMe(request, env, group, p) {
  const body = await readJsonBody(request);
  const fields = {};
  if ('wishlist' in body) fields.wishlist = optionalText(body.wishlist, 'Wishlist', LIMITS.wishlist);
  if ('email' in body) {
    fields.email = mail.emailEnabled(env)
      ? requiredEmail(body.email, 'Email', 'Your email cannot be empty')
      : optionalEmail(body.email, 'Email');
  }
  if ('name' in body) {
    const name = singleLine(body.name, 'Name', LIMITS.participantName, true);
    const key = nameKey(name);
    if (key !== (p.name_key ?? nameKey(p.name))) {
      const clash = await db.findParticipantByNameKey(env.DB, group.id, key);
      if (clash && clash.id !== p.id) throw new HttpError(409, 'That name is already taken');
    }
    fields.name = name;
    fields.name_key = key;
  }
  if (Object.keys(fields).length === 0) throw new HttpError(400, 'Nothing to update');
  let updated;
  try {
    updated = await db.updateParticipant(env.DB, group.id, p.id, fields);
  } catch (e) {
    if (UNIQUE_RE.test(String(e?.message))) throw new HttpError(409, 'That name is already taken');
    throw e;
  }
  return json({ me: meView(updated) });
}

async function listMyMessages(env, group, p) {
  if (group.status !== 'drawn') return json({ toGiftee: [], fromSanta: [] });
  const santa = await db.getSantaOf(env.DB, group.id, p.id);
  const [toGiftee, fromSanta] = await Promise.all([
    p.giftee_id ? db.listMessages(env.DB, group.id, p.id, p.giftee_id) : [],
    santa ? db.listMessages(env.DB, group.id, santa.id, p.id) : [],
  ]);
  return json({ toGiftee: toGiftee.map(messageView), fromSanta: fromSanta.map(messageView) });
}

async function postMyMessage(request, env, group, p) {
  if (group.status !== 'drawn') throw new HttpError(409, 'Messages open once names are drawn');
  const body = await readJsonBody(request);
  const text = requiredText(body.body, 'Message', LIMITS.messageBody);
  let santaId;
  let gifteeId;
  let fromRole;
  if (body.thread === 'giftee') {
    if (!p.giftee_id) throw new HttpError(409, 'You have no giftee yet');
    santaId = p.id;
    gifteeId = p.giftee_id;
    fromRole = 'santa';
  } else if (body.thread === 'santa') {
    const santa = await db.getSantaOf(env.DB, group.id, p.id);
    if (!santa) throw new HttpError(409, 'You have no Secret Santa yet');
    santaId = santa.id;
    gifteeId = p.id;
    fromRole = 'giftee';
  } else {
    throw new HttpError(400, "thread must be 'giftee' or 'santa'");
  }
  const n = await db.countMessages(env.DB, group.id, santaId, gifteeId);
  if (n >= LIMITS.maxMessagesPerThread) {
    throw new HttpError(409, `This thread is full (${LIMITS.maxMessagesPerThread} messages)`);
  }
  const m = await db.insertMessage(env.DB, {
    groupId: group.id,
    santaId,
    gifteeId,
    fromRole,
    body: text,
    createdAt: db.nowIso(),
  });
  return json({ message: messageView(m) }, 201);
}

// ---------- gifts ----------

async function deliverGiftEmail(env, { group, giftee, gift, giftToken }) {
  if (!mail.emailEnabled(env)) {
    return { emailSent: false, emailStatus: 'disabled', gift };
  }
  if (!giftee || !giftee.email) {
    return { emailSent: false, emailStatus: 'no_recipient_email', gift };
  }
  const msg = mail.giftEmail({
    base: mail.publicUrl(env),
    group,
    giftee,
    giftToken,
    title: gift.title,
  });
  const sent = await mail.sendMail(env, { to: giftee.email, ...msg });
  if (!sent) {
    return { emailSent: false, emailStatus: 'failed', gift };
  }
  const updated = await db.markGiftEmailed(env.DB, group.id, gift.id, db.nowIso());
  return { emailSent: true, emailStatus: 'sent', gift: updated || gift };
}

async function createMyGift(request, env, group, p) {
  if (group.status !== 'drawn') throw new HttpError(409, 'Gifts open once names are drawn');
  if (!p.giftee_id) throw new HttpError(409, 'You have no giftee yet');
  const existing = await db.getGiftBySanta(env.DB, group.id, p.id);
  if (existing) throw new HttpError(409, 'You already wrapped a gift; edit it instead');

  const { body, files } = await readPayloadAndFiles(request);
  const uploadedFile = files.get('file') || null;
  const title = singleLine(body.title, 'Gift title', LIMITS.giftTitle);
  const message = uploadedFile
    ? (optionalText(body.message, 'Gift message', LIMITS.giftMessage) ?? '')
    : requiredText(body.message, 'Gift message', LIMITS.giftMessage);
  const giftUrl = optionalHttpUrl(body.giftUrl, 'Gift link', LIMITS.giftUrl);
  const style = wrapStyle(body.wrapStyle);

  let fileMeta = null;
  if (uploadedFile) {
    fileMeta = await uploadGiftFile(env, `groups/${group.id}`, uploadedFile, 'Gift file');
  }

  const giftToken = randomToken();
  const tokenHash = await sha256Hex(giftToken);
  const now = db.nowIso();

  let gift;
  try {
    gift = await db.createGift(env.DB, {
      id: randomId(16, PARTICIPANT_ID_ALPHABET),
      groupId: group.id,
      santaId: p.id,
      gifteeId: p.giftee_id,
      tokenHash,
      title,
      message,
      giftUrl,
      wrapStyle: style,
      ...(fileMeta || {}),
      createdAt: now,
      updatedAt: now,
    });
  } catch (e) {
    if (fileMeta) await deleteR2Files(env, [fileMeta.fileKey]);
    if (UNIQUE_RE.test(String(e?.message))) {
      throw new HttpError(409, 'You already wrapped a gift; edit it instead');
    }
    throw e;
  }
  if (!gift) {
    if (fileMeta) await deleteR2Files(env, [fileMeta.fileKey]);
    throw new HttpError(409, 'The draw was reset; gifts are closed');
  }

  const giftee = await db.getParticipantById(env.DB, group.id, p.giftee_id);
  const delivery = await deliverGiftEmail(env, { group, giftee, gift, giftToken });
  return json(
    {
      gift: sentGiftView(delivery.gift),
      giftToken,
      emailSent: delivery.emailSent,
      emailStatus: delivery.emailStatus,
    },
    201,
  );
}

async function patchMyGift(request, env, group, p) {
  if (group.status !== 'drawn') throw new HttpError(409, 'Gifts open once names are drawn');
  const existing = await db.getGiftBySanta(env.DB, group.id, p.id);
  if (!existing) throw new HttpError(404, 'You have not wrapped a gift yet');

  const { body, files } = await readPayloadAndFiles(request);
  const uploadedFile = files.get('file') || null;
  const removeFile = Boolean(body.removeFile);
  const willHaveFile = Boolean(uploadedFile || (existing.file_key && !removeFile));

  const fields = {};
  if ('title' in body) fields.title = singleLine(body.title, 'Gift title', LIMITS.giftTitle);
  if ('message' in body) {
    fields.message = willHaveFile
      ? (optionalText(body.message, 'Gift message', LIMITS.giftMessage) ?? '')
      : requiredText(body.message, 'Gift message', LIMITS.giftMessage);
  } else if (!willHaveFile && !String(existing.message || '').trim()) {
    throw new ValidationError('Add either a gift message or an attached file');
  }
  if ('giftUrl' in body) fields.gift_url = optionalHttpUrl(body.giftUrl, 'Gift link', LIMITS.giftUrl);
  if ('wrapStyle' in body) fields.wrap_style = wrapStyle(body.wrapStyle);

  let newFileMeta = null;
  let oldKeyToDelete = null;
  if (uploadedFile) {
    newFileMeta = await uploadGiftFile(env, `groups/${group.id}`, uploadedFile, 'Gift file');
    fields.file_key = newFileMeta.fileKey;
    fields.file_name = newFileMeta.fileName;
    fields.file_type = newFileMeta.fileType;
    fields.file_size = newFileMeta.fileSize;
    if (existing.file_key) oldKeyToDelete = existing.file_key;
  } else if (removeFile && existing.file_key) {
    fields.file_key = null;
    fields.file_name = null;
    fields.file_type = null;
    fields.file_size = null;
    oldKeyToDelete = existing.file_key;
  }

  if (Object.keys(fields).length === 0) throw new HttpError(400, 'Nothing to update');

  fields.updated_at = db.nowIso();
  let updated;
  try {
    updated = await db.updateGift(env.DB, group.id, existing.id, fields);
  } catch (e) {
    if (newFileMeta) await deleteR2Files(env, [newFileMeta.fileKey]);
    throw e;
  }
  if (oldKeyToDelete) await deleteR2Files(env, [oldKeyToDelete]);
  return json({ gift: sentGiftView(updated) });
}

async function resendMyGift(env, group, p) {
  if (group.status !== 'drawn') throw new HttpError(409, 'Gifts open once names are drawn');
  const existing = await db.getGiftBySanta(env.DB, group.id, p.id);
  if (!existing) throw new HttpError(404, 'You have not wrapped a gift yet');

  const giftToken = randomToken();
  const hash = await sha256Hex(giftToken);
  const updated = await db.setGiftEmailTokenHash(env.DB, group.id, existing.id, hash, db.nowIso());
  const giftee = await db.getParticipantById(env.DB, group.id, existing.giftee_id);
  const delivery = await deliverGiftEmail(env, { group, giftee, gift: updated, giftToken });
  return json({
    gift: sentGiftView(delivery.gift),
    giftToken,
    emailSent: delivery.emailSent,
    emailStatus: delivery.emailStatus,
  });
}

async function resolveGiftAccess(request, env, group, { allowPreview = false, allowQueryToken = false } = {}) {
  const token = allowQueryToken ? bearerOrQuery(request) : bearer(request);
  if (!token || !isToken(token)) throw new HttpError(401, 'Gift link required');
  const hash = await sha256Hex(token);
  const url = new URL(request.url);
  const wantsPreview = allowPreview && url.searchParams.get('preview') === '1';

  if (wantsPreview) {
    const p = await db.getParticipantByTokenHash(env.DB, group.id, hash);
    const ok = p && (timingSafeEqual(hash, p.token_hash) || timingSafeEqual(hash, p.email_token_hash || ''));
    if (!ok) throw new HttpError(403, 'This personal link is not valid for this group');
    if (group.status !== 'drawn') throw new HttpError(409, 'Names have not been drawn yet');
    const gift = await db.getGiftBySanta(env.DB, group.id, p.id);
    if (!gift) throw new HttpError(404, 'You have not wrapped a gift yet');
    const giftee = await db.getParticipantById(env.DB, group.id, gift.giftee_id);
    return {
      gift,
      recipientName: giftee ? giftee.name : 'your giftee',
      preview: true,
      viewerRole: 'santa',
    };
  }

  // 1. Direct gift link token (sent by email or shared manually)
  const byToken = await db.getGiftByTokenHash(env.DB, group.id, hash);
  const giftTokenOk =
    byToken &&
    (timingSafeEqual(hash, byToken.token_hash) || timingSafeEqual(hash, byToken.email_token_hash || ''));
  if (giftTokenOk) {
    if (group.status !== 'drawn') throw new HttpError(404, 'This gift is no longer available');
    const giftee = await db.getParticipantById(env.DB, group.id, byToken.giftee_id);
    return {
      gift: byToken,
      recipientName: giftee ? giftee.name : 'Friend',
      preview: false,
      viewerRole: 'gift_link',
    };
  }

  // 2. Giftee's personal participant token (opening from their personal page)
  const p = await db.getParticipantByTokenHash(env.DB, group.id, hash);
  const participantOk =
    p && (timingSafeEqual(hash, p.token_hash) || timingSafeEqual(hash, p.email_token_hash || ''));
  if (participantOk) {
    if (group.status !== 'drawn') throw new HttpError(404, 'Names have not been drawn yet');
    const gift = await db.getGiftByGiftee(env.DB, group.id, p.id);
    if (!gift) throw new HttpError(404, 'Your Secret Santa has not sent a gift yet');
    return {
      gift,
      recipientName: p.name,
      preview: false,
      viewerRole: 'participant',
    };
  }

  throw new HttpError(403, 'This gift link is not valid for this group');
}

async function getGift(request, env, group) {
  const { gift, recipientName, preview, viewerRole } = await resolveGiftAccess(request, env, group, {
    allowPreview: true,
  });
  return json({
    group: publicGroup(env, group),
    gift: giftRevealView(gift, recipientName),
    preview,
    viewerRole,
  });
}

async function openGift(request, env, group) {
  const { gift } = await resolveGiftAccess(request, env, group, { allowPreview: false });
  const updated = await db.markGiftOpened(env.DB, group.id, gift.id, db.nowIso());
  return json({ openedAt: updated ? updated.opened_at : db.nowIso() });
}

async function getGiftFile(request, env, group) {
  const { gift } = await resolveGiftAccess(request, env, group, {
    allowPreview: true,
    allowQueryToken: true,
  });
  return serveStoredFile(request, env, gift);
}

// ---------- standalone gift trees ("Under the Tree") ----------

async function loadTree(env, id) {
  if (!isGroupId(id)) throw new HttpError(404, 'Gift showcase not found');
  const tree = await db.getGiftTree(env.DB, id);
  if (!tree) throw new HttpError(404, 'Gift showcase not found');
  return tree;
}

async function resolveTreeRole(request, tree, { requireEdit = false, allowQueryToken = false } = {}) {
  const token = allowQueryToken ? bearerOrQuery(request) : bearer(request);
  if (!token || !isToken(token)) throw new HttpError(401, 'Showcase link required');
  const hash = await sha256Hex(token);
  const isEdit = timingSafeEqual(hash, tree.edit_token_hash);
  const isView = timingSafeEqual(hash, tree.view_token_hash);
  if (requireEdit) {
    if (!isEdit) throw new HttpError(403, 'This edit link is not valid for this showcase');
    return 'edit';
  }
  if (isEdit) return 'edit';
  if (isView) return 'view';
  throw new HttpError(403, 'This link is not valid for this showcase');
}

async function createTree(request, env) {
  await enforceRateLimit(env.CREATE_LIMITER, clientIp(request));
  const { body, files } = await readPayloadAndFiles(request);
  const title = singleLine(body.title, 'Showcase title', LIMITS.treeTitle, true);
  const subtitle = singleLine(body.subtitle, 'Subtitle', LIMITS.treeSubtitle, false);

  const fileIndices = new Set();
  for (const key of files.keys()) {
    const m = /^file_(\d+)$/.exec(key);
    if (m) fileIndices.add(Number(m[1]));
  }
  const items = treeGiftsPayload(body.gifts, { fileIndices });

  const viewToken = randomToken();
  const editToken = randomToken();
  const [viewTokenHash, editTokenHash] = await Promise.all([
    sha256Hex(viewToken),
    sha256Hex(editToken),
  ]);
  const now = db.nowIso();

  // Upload any attached files to R2 before inserting into D1; clean up if anything fails.
  const uploadedKeys = [];
  const uploadedByIndex = new Map();
  try {
    for (let idx = 0; idx < items.length; idx++) {
      const f = files.get(`file_${idx}`);
      if (!f) continue;
      const meta = await uploadGiftFile(env, 'trees', f, `Gift #${idx + 1} file`);
      uploadedKeys.push(meta.fileKey);
      uploadedByIndex.set(idx, meta);
    }
  } catch (e) {
    await deleteR2Files(env, uploadedKeys);
    throw e;
  }

  let created = null;
  try {
    for (let i = 0; i < 5 && !created; i++) {
      const id = randomId(10);
      const giftRows = items.map((item, idx) => ({
        ...item,
        ...(uploadedByIndex.get(idx) || {}),
        id: randomId(16, PARTICIPANT_ID_ALPHABET),
        createdAt: now,
        updatedAt: now,
        openedAt: null,
      }));
      try {
        created = await db.createGiftTree(
          env.DB,
          { id, title, subtitle, viewTokenHash, editTokenHash, createdAt: now, updatedAt: now },
          giftRows,
        );
      } catch (e) {
        if (!UNIQUE_RE.test(String(e?.message))) throw e;
      }
    }
  } catch (e) {
    await deleteR2Files(env, uploadedKeys);
    throw e;
  }
  if (!created) {
    await deleteR2Files(env, uploadedKeys);
    throw new HttpError(500, 'Could not allocate a showcase id, please retry');
  }
  return json(
    {
      tree: treeView(created.tree),
      gifts: created.gifts.map(treeGiftView),
      viewToken,
      editToken,
    },
    201,
  );
}

async function getTree(request, env, tree) {
  const role = await resolveTreeRole(request, tree);
  const gifts = await db.listTreeGifts(env.DB, tree.id);
  return json({ tree: treeView(tree), gifts: gifts.map(treeGiftView), role });
}

async function putTree(request, env, tree) {
  await resolveTreeRole(request, tree, { requireEdit: true });
  const { body, files } = await readPayloadAndFiles(request);
  const title = singleLine(body.title, 'Showcase title', LIMITS.treeTitle, true);
  const subtitle = singleLine(body.subtitle, 'Subtitle', LIMITS.treeSubtitle, false);

  const existing = await db.listTreeGifts(env.DB, tree.id);
  const existingMap = new Map(existing.map((g) => [g.id, g]));
  const existingFileIds = new Set(existing.filter((g) => g.file_key).map((g) => g.id));
  const fileIndices = new Set();
  for (const key of files.keys()) {
    const m = /^file_(\d+)$/.exec(key);
    if (m) fileIndices.add(Number(m[1]));
  }
  const items = treeGiftsPayload(body.gifts, { fileIndices, existingFileIds });

  const uploadedKeys = [];
  const uploadedByIndex = new Map();
  try {
    for (let idx = 0; idx < items.length; idx++) {
      const f = files.get(`file_${idx}`);
      if (!f) continue;
      const meta = await uploadGiftFile(env, `trees/${tree.id}`, f, `Gift #${idx + 1} file`);
      uploadedKeys.push(meta.fileKey);
      uploadedByIndex.set(idx, meta);
    }
  } catch (e) {
    await deleteR2Files(env, uploadedKeys);
    throw e;
  }

  const usedIds = new Set();
  const keptOldKeys = new Set();
  const now = db.nowIso();

  const nextGifts = items.map((item, idx) => {
    const prev = item.id && !usedIds.has(item.id) ? existingMap.get(item.id) : null;
    const id = prev ? prev.id : randomId(16, PARTICIPANT_ID_ALPHABET);
    usedIds.add(id);

    const freshFile = uploadedByIndex.get(idx);
    let fileFields;
    if (freshFile) {
      fileFields = freshFile;
    } else if (prev && prev.file_key && !item.removeFile) {
      keptOldKeys.add(prev.file_key);
      fileFields = {
        fileKey: prev.file_key,
        fileName: prev.file_name,
        fileType: prev.file_type,
        fileSize: prev.file_size,
      };
    } else {
      fileFields = { fileKey: null, fileName: null, fileType: null, fileSize: null };
    }

    return {
      ...item,
      ...fileFields,
      id,
      createdAt: prev ? prev.created_at : now,
      updatedAt: now,
      openedAt: prev ? prev.opened_at : null,
    };
  });

  let updated;
  try {
    updated = await db.updateGiftTree(
      env.DB,
      tree.id,
      { title, subtitle, updatedAt: now },
      nextGifts,
    );
  } catch (e) {
    await deleteR2Files(env, uploadedKeys);
    throw e;
  }

  const removedOldKeys = existing
    .map((g) => g.file_key)
    .filter((k) => k && !keptOldKeys.has(k));
  if (removedOldKeys.length) await deleteR2Files(env, removedOldKeys);

  return json({ tree: treeView(updated.tree), gifts: updated.gifts.map(treeGiftView) });
}

async function openTreeGift(request, env, tree, giftId) {
  await resolveTreeRole(request, tree);
  if (!isParticipantId(giftId)) throw new HttpError(404, 'Gift not found');
  const existing = await db.getTreeGiftById(env.DB, tree.id, giftId);
  if (!existing) throw new HttpError(404, 'Gift not found');
  const updated = await db.markTreeGiftOpened(env.DB, tree.id, giftId, db.nowIso());
  return json({ id: giftId, openedAt: updated ? updated.opened_at : db.nowIso() });
}

async function getTreeGiftFile(request, env, tree, giftId) {
  await resolveTreeRole(request, tree, { allowQueryToken: true });
  if (!isParticipantId(giftId)) throw new HttpError(404, 'Gift not found');
  const existing = await db.getTreeGiftById(env.DB, tree.id, giftId);
  if (!existing) throw new HttpError(404, 'Gift not found');
  return serveStoredFile(request, env, existing);
}

async function resetTree(request, env, tree) {
  await resolveTreeRole(request, tree, { requireEdit: true });
  const updated = await db.resetGiftTreeOpened(env.DB, tree.id, db.nowIso());
  return json({ tree: treeView(updated.tree), gifts: updated.gifts.map(treeGiftView) });
}

async function removeTree(request, env, tree) {
  await resolveTreeRole(request, tree, { requireEdit: true });
  const fileKeys = await db.listTreeGiftFileKeys(env.DB, tree.id);
  await db.deleteGiftTree(env.DB, tree.id);
  await deleteR2Files(env, fileKeys);
  return noContent();
}

async function routeTrees(request, env, parts, method) {
  // POST /api/trees
  if (parts.length === 2) {
    if (method === 'POST') return createTree(request, env);
    throw new HttpError(405, 'Method not allowed');
  }
  const tree = await loadTree(env, parts[2]);
  const rest = parts.slice(3);

  // /api/trees/:id
  if (rest.length === 0) {
    if (method === 'GET') return getTree(request, env, tree);
    if (method === 'PUT') return putTree(request, env, tree);
    if (method === 'DELETE') return removeTree(request, env, tree);
    throw new HttpError(405, 'Method not allowed');
  }

  // POST /api/trees/:id/reset
  if (rest.length === 1 && rest[0] === 'reset') {
    if (method === 'POST') return resetTree(request, env, tree);
    throw new HttpError(405, 'Method not allowed');
  }

  // POST /api/trees/:id/gifts/:gid/open  |  GET /api/trees/:id/gifts/:gid/file
  if (rest.length === 3 && rest[0] === 'gifts') {
    if (rest[2] === 'open') {
      if (method === 'POST') return openTreeGift(request, env, tree, rest[1]);
      throw new HttpError(405, 'Method not allowed');
    }
    if (rest[2] === 'file') {
      if (method === 'GET') return getTreeGiftFile(request, env, tree, rest[1]);
      throw new HttpError(405, 'Method not allowed');
    }
  }

  throw new HttpError(404, 'Not found');
}

// ---------- router ----------

async function routeApi(request, env, ctx) {
  const url = new URL(request.url);
  const method = request.method.toUpperCase();
  const parts = url.pathname.split('/').filter(Boolean); // ['api', 'groups', ...]

  if (method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        Allow: 'GET, POST, PATCH, PUT, DELETE, OPTIONS',
        'Cache-Control': 'no-store',
      },
    });
  }

  // GET /api/config
  if (parts[1] === 'config' && parts.length === 2) {
    if (method === 'GET') return getConfig(env);
    throw new HttpError(405, 'Method not allowed');
  }

  // /api/trees/* ("Under the Tree" standalone showcases)
  if (parts[1] === 'trees') {
    return routeTrees(request, env, parts, method);
  }

  if (parts[1] !== 'groups') throw new HttpError(404, 'Not found');

  // POST /api/groups
  if (parts.length === 2) {
    if (method === 'POST') return createGroup(request, env, ctx);
    throw new HttpError(405, 'Method not allowed');
  }

  const groupId = parts[2];
  const group = await loadGroup(env, groupId);
  const rest = parts.slice(3);

  // /api/groups/:id
  if (rest.length === 0) {
    if (method === 'GET') return getGroupPublic(env, group);
    if (method === 'PATCH') {
      await requireAdmin(request, group);
      return patchGroup(request, env, group);
    }
    if (method === 'DELETE') {
      await requireAdmin(request, group);
      return deleteGroup(env, group);
    }
    throw new HttpError(405, 'Method not allowed');
  }

  const [seg, sub, sub2] = rest;

  if (seg === 'participants') {
    if (rest.length === 1 && method === 'POST') return joinGroup(request, env, group, ctx);
    if (rest.length === 2 && method === 'DELETE') {
      await requireAdmin(request, group);
      return removeParticipant(env, group, sub);
    }
    throw new HttpError(rest.length <= 2 ? 405 : 404, rest.length <= 2 ? 'Method not allowed' : 'Not found');
  }

  if (rest.length === 1) {
    switch (seg) {
      case 'admin':
        if (method !== 'GET') throw new HttpError(405, 'Method not allowed');
        await requireAdmin(request, group);
        return adminView(env, group);
      case 'exclusions':
        if (method !== 'PUT') throw new HttpError(405, 'Method not allowed');
        await requireAdmin(request, group);
        return putExclusions(request, env, group);
      case 'draw':
        if (method !== 'POST') throw new HttpError(405, 'Method not allowed');
        await requireAdmin(request, group);
        return drawNames(env, group, ctx);
      case 'reset':
        if (method !== 'POST') throw new HttpError(405, 'Method not allowed');
        await requireAdmin(request, group);
        return resetDraw(env, group);
      case 'me': {
        const p = await requireParticipant(request, env, group);
        if (method === 'GET') return me(env, group, p);
        if (method === 'PATCH') return patchMe(request, env, group, p);
        throw new HttpError(405, 'Method not allowed');
      }
      case 'gift': {
        if (method === 'GET') return getGift(request, env, group);
        throw new HttpError(405, 'Method not allowed');
      }
      default:
        throw new HttpError(404, 'Not found');
    }
  }

  if (seg === 'gift' && sub === 'open' && sub2 === undefined) {
    if (method === 'POST') return openGift(request, env, group);
    throw new HttpError(405, 'Method not allowed');
  }

  if (seg === 'gift' && sub === 'file' && sub2 === undefined) {
    if (method === 'GET') return getGiftFile(request, env, group);
    throw new HttpError(405, 'Method not allowed');
  }

  if (seg === 'me' && sub === 'messages' && sub2 === undefined) {
    const p = await requireParticipant(request, env, group);
    if (method === 'GET') return listMyMessages(env, group, p);
    if (method === 'POST') return postMyMessage(request, env, group, p);
    throw new HttpError(405, 'Method not allowed');
  }

  if (seg === 'me' && sub === 'gift') {
    if (sub2 === undefined) {
      if (method !== 'POST' && method !== 'PATCH') throw new HttpError(405, 'Method not allowed');
      const p = await requireParticipant(request, env, group);
      return method === 'POST' ? createMyGift(request, env, group, p) : patchMyGift(request, env, group, p);
    }
    if (sub2 === 'resend' && rest.length === 3) {
      if (method !== 'POST') throw new HttpError(405, 'Method not allowed');
      const p = await requireParticipant(request, env, group);
      return resendMyGift(env, group, p);
    }
  }

  throw new HttpError(404, 'Not found');
}

// ---------- cron: automatic draw + retention sweep (see wrangler.jsonc) ----------

/**
 * Draw every open group whose scheduled day (UTC) has arrived. Groups with
 * fewer than 3 people are left alone and retried next hour. When the
 * exclusions make a draw impossible the schedule is cancelled (draw_at = NULL)
 * and the organizer is told, so this does not repeat every hour.
 */
async function autoDraw(env) {
  const today = todayUtc();
  const due = await db.listGroupsDueForDraw(env.DB, today);
  for (const group of due) {
    try {
      const [ids, exclusions] = await Promise.all([
        db.listParticipantIds(env.DB, group.id),
        db.getExclusions(env.DB, group.id),
      ]);
      if (ids.length < 3) {
        console.log(`Auto draw: group ${group.id} has ${ids.length} participant(s), waiting`);
        continue;
      }
      const updated = await performDraw(env, group, ids, exclusions);
      console.log(`Auto draw: group ${group.id} drawn`);
      await notifyDraw(env, updated);
    } catch (e) {
      if (e && e.status === 422) {
        const cancelled = await db.cancelAutoDraw(env.DB, group.id);
        console.warn(`Auto draw: group ${group.id} cancelled: ${e.message}`);
        if (cancelled && cancelled.organizer_email && mail.emailEnabled(env)) {
          const msg = mail.autoDrawCancelledEmail({ group: cancelled, reason: e.message });
          await mail.sendMail(env, { to: cancelled.organizer_email, ...msg });
        }
      } else {
        // 409 (set changed under us / drawn concurrently) or an unexpected error: retry next hour.
        console.error(`Auto draw: group ${group.id} skipped: ${e?.message || e}`);
      }
    }
  }
}

async function purgeExpired(env) {
  const days = Number(env.RETENTION_DAYS) > 0 ? Number(env.RETENTION_DAYS) : DEFAULT_RETENTION_DAYS;
  const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  const cutoffIso = cutoff.toISOString();
  const cutoffDate = cutoffIso.slice(0, 10);
  const removed = await db.purgeExpiredGroups(env.DB, cutoffDate, cutoffIso);
  if (removed.fileKeys.length) await deleteR2Files(env, removed.fileKeys);
  if (removed.count) console.log(`Retention sweep removed ${removed.count} expired group(s)`);
  const removedTrees = await db.purgeExpiredTrees(env.DB, cutoffIso);
  if (removedTrees.fileKeys.length) await deleteR2Files(env, removedTrees.fileKeys);
  if (removedTrees.count) console.log(`Retention sweep removed ${removedTrees.count} expired gift showcase(s)`);
}

// The app can be mounted under a path prefix (env.BASE_PATH, e.g. "/secret-santa"
// on a shared domain) or at the root (workers.dev, local dev). In prefixed mode the
// prefix is stripped before routing, redirects coming back from the assets binding
// get it re-added, and the SPA shell's <base href> is rewritten so every relative
// URL in the page resolves under the prefix.
function basePath(env) {
  const raw = (env.BASE_PATH || '').trim();
  if (!raw || raw === '/') return '';
  return `/${raw.replace(/^\/+|\/+$/g, '')}`;
}

async function handleApi(request, env, ctx) {
  try {
    return await routeApi(request, env, ctx);
  } catch (e) {
    if (e instanceof HttpError) return error(e.status, e.message);
    if (e instanceof ValidationError) return error(e.status || 400, e.message);
    console.error('Unhandled API error', e);
    return error(500, 'Something went wrong on our side');
  }
}

async function serveApp(request, env, ctx, base) {
  const url = new URL(request.url);
  if (url.pathname === '/api' || url.pathname.startsWith('/api/')) return handleApi(request, env, ctx);
  const res = await env.ASSETS.fetch(request);
  if (!base) return rewriteShell(res, url.origin, '');
  const location = res.headers.get('Location');
  if (res.status >= 300 && res.status < 400 && location && location.startsWith('/')) {
    const headers = new Headers(res.headers);
    headers.set('Location', `${base}${location}`);
    return new Response(null, { status: res.status, headers });
  }
  return rewriteShell(res, url.origin, base);
}

// The SPA shell is static, but link previews need absolute URLs and a prefixed
// deployment needs its <base href>, so both are filled in on the way out.
function rewriteShell(res, origin, base) {
  const type = res.headers.get('Content-Type') || '';
  if (!type.includes('text/html')) return res;
  // Previews are fetched by other services, so the URL must be the public https one.
  const publicOrigin = /^http:\/\/(localhost|127\.0\.0\.1)(:|$)/.test(origin) ? origin : origin.replace(/^http:/, 'https:');
  const absolute = (value) => {
    if (!value || /^https?:\/\//i.test(value)) return value;
    const path = value.replace(/^\.?\//, '');
    return `${publicOrigin}${base}/${path}`;
  };
  return new HTMLRewriter()
    .on('base[href]', { element(el) { el.setAttribute('href', `${base}/`); } })
    .on('meta[property="og:url"], meta[property="og:image"], meta[name="twitter:image"]', {
      element(el) { el.setAttribute('content', absolute(el.getAttribute('content'))); },
    })
    .transform(res);
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const base = basePath(env);
    if (!base) return serveApp(request, env, ctx, '');

    if (url.pathname === base) {
      return Response.redirect(`${url.origin}${base}/${url.search}`, 301);
    }
    if (url.pathname.startsWith(`${base}/`)) {
      const inner = new URL(request.url);
      inner.pathname = url.pathname.slice(base.length);
      return serveApp(new Request(inner, request), env, ctx, base);
    }
    // Root mode for the Worker's own hostnames; anything else on a shared domain
    // that is outside the prefix belongs to the site behind it.
    const own = url.hostname.endsWith('.workers.dev') || url.hostname === 'localhost' || url.hostname === '127.0.0.1';
    return own ? serveApp(request, env, ctx, '') : fetch(request);
  },

  // Hourly: scheduled draws first, then the (cheap) retention sweep. One
  // failing must not stop the other.
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(
      (async () => {
        await autoDraw(env).catch((e) => console.error('Auto draw failed', e));
        await purgeExpired(env).catch((e) => console.error('Retention sweep failed', e));
      })(),
    );
  },
};

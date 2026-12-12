// Secret Santa Worker: /api/* is handled here, everything else is served from
// the static assets binding (SPA fallback configured in wrangler.jsonc).
// Optionally mounted under a path prefix, see basePath() at the bottom.

import * as db from './db.js';
import { randomId, randomToken, sha256Hex, timingSafeEqual } from './crypto.js';
import { draw } from './draw.js';
import {
  LIMITS,
  ValidationError,
  checkExclusionLoad,
  exclusionPairs,
  isGroupId,
  isParticipantId,
  isToken,
  nameKey,
  optionalDate,
  optionalText,
  readJsonBody,
  requiredText,
  singleLine,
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

// ---------- serializers (never expose hashes / giftee ids where not allowed) ----------

function publicGroup(g, extra = {}) {
  return {
    id: g.id,
    name: g.name,
    budget: g.budget ?? null,
    exchangeDate: g.exchange_date ?? null,
    description: g.description ?? null,
    status: g.status,
    createdAt: g.created_at,
    drawnAt: g.drawn_at ?? null,
    ...extra,
  };
}

function meView(p) {
  return { id: p.id, name: p.name, wishlist: p.wishlist ?? null };
}

function messageView(m) {
  return { id: m.id, fromRole: m.from_role, body: m.body, createdAt: m.created_at };
}

// ---------- auth ----------

function bearer(request) {
  const h = request.headers.get('authorization') || '';
  const m = /^Bearer\s+(\S+)$/i.exec(h.trim());
  return m ? m[1] : null;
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
  if (!p || !timingSafeEqual(hash, p.token_hash)) {
    throw new HttpError(403, 'This personal link is not valid for this group');
  }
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

async function createGroup(request, env) {
  await enforceRateLimit(env.CREATE_LIMITER, clientIp(request));
  const body = await readJsonBody(request);
  const name = singleLine(body.name, 'Group name', LIMITS.groupName, true);
  const budget = singleLine(body.budget, 'Budget', LIMITS.budget);
  const exchangeDate = optionalDate(body.exchangeDate, 'Exchange date');
  const description = optionalText(body.description, 'Description', LIMITS.description);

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
      });
    } catch (e) {
      if (!UNIQUE_RE.test(String(e?.message))) throw e;
    }
  }
  if (!group) throw new HttpError(500, 'Could not allocate a group id, please retry');
  return json({ group: publicGroup(group), adminToken }, 201);
}

async function getGroupPublic(env, group) {
  const [participants, exclusionCount] = await Promise.all([
    db.listParticipantsPublic(env.DB, group.id),
    db.countExclusions(env.DB, group.id),
  ]);
  return json({
    group: publicGroup(group, { participantCount: participants.length, exclusionCount }),
    participants: participants.map((p) => ({ id: p.id, name: p.name })),
  });
}

const NAME_TAKEN = 'Someone with that name already joined; add a last initial';

async function joinGroup(request, env, group) {
  if (group.status !== 'open') throw new HttpError(409, 'The draw is done; joining is closed');
  await enforceRateLimit(env.JOIN_LIMITER, `${group.id}:${clientIp(request)}`);
  const body = await readJsonBody(request);
  const name = singleLine(body.name, 'Name', LIMITS.participantName, true);
  const wishlist = optionalText(body.wishlist, 'Wishlist', LIMITS.wishlist);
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
    });
  } catch (e) {
    if (UNIQUE_RE.test(String(e?.message))) throw new HttpError(409, NAME_TAKEN);
    throw e;
  }
  // The insert is conditional on the group still being open (draw raced us).
  if (!participant) throw new HttpError(409, 'The draw just happened; joining is closed');
  return json({ participant: meView(participant), token }, 201);
}

async function adminView(env, group) {
  const [participants, exclusions] = await Promise.all([
    db.listParticipantsAdmin(env.DB, group.id),
    db.getExclusions(env.DB, group.id),
  ]);
  return json({
    group: publicGroup(group, { participantCount: participants.length }),
    participants: participants.map((p) => ({
      id: p.id,
      name: p.name,
      wishlist: p.wishlist ?? null,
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
  if (Object.keys(fields).length === 0) throw new HttpError(400, 'Nothing to update');
  const updated = await db.updateGroup(env.DB, group.id, fields);
  return json({ group: publicGroup(updated) });
}

async function removeParticipant(env, group, pid) {
  if (group.status !== 'open') throw new HttpError(409, 'Reset the draw before removing people');
  if (!isParticipantId(pid)) throw new HttpError(404, 'Participant not found');
  const p = await db.getParticipantById(env.DB, group.id, pid);
  if (!p) throw new HttpError(404, 'Participant not found');
  await db.deleteParticipant(env.DB, group.id, pid);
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

async function drawNames(env, group) {
  if (group.status !== 'open') throw new HttpError(409, 'Names have already been drawn');
  const ids = await db.listParticipantIds(env.DB, group.id);
  if (ids.length < 3) throw new HttpError(409, 'At least 3 participants are needed to draw');
  const exclusions = await db.getExclusions(env.DB, group.id);
  // Participants may have left since the exclusions were saved: re-check the load.
  checkExclusionLoad(ids, exclusions);
  const assignments = draw(ids, exclusions);
  if (!assignments) {
    throw new HttpError(422, 'These exclusions make a draw impossible; remove some and try again');
  }
  const { ok, group: updated } = await db.applyDraw(env.DB, group.id, assignments, db.nowIso());
  if (!ok) {
    if (updated && updated.status === 'drawn') throw new HttpError(409, 'Names have already been drawn');
    throw new HttpError(409, 'Participants changed while drawing; please check the list and draw again');
  }
  return json({ group: publicGroup(updated) });
}

async function resetDraw(env, group) {
  const updated = await db.resetDraw(env.DB, group.id);
  return json({ group: publicGroup(updated) });
}

async function deleteGroup(env, group) {
  await db.deleteGroup(env.DB, group.id);
  return noContent();
}

async function me(env, group, p) {
  let giftee = null;
  if (group.status === 'drawn' && p.giftee_id) {
    const g = await db.getParticipantById(env.DB, group.id, p.giftee_id);
    if (g) giftee = meView(g);
  }
  const exclusionCount = await db.countExclusions(env.DB, group.id);
  return json({ group: publicGroup(group, { exclusionCount }), me: meView(p), giftee });
}

async function patchMe(request, env, group, p) {
  const body = await readJsonBody(request);
  const fields = {};
  if ('wishlist' in body) fields.wishlist = optionalText(body.wishlist, 'Wishlist', LIMITS.wishlist);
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

// ---------- router ----------

async function routeApi(request, env) {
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

  if (parts[1] !== 'groups') throw new HttpError(404, 'Not found');

  // POST /api/groups
  if (parts.length === 2) {
    if (method === 'POST') return createGroup(request, env);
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
    if (rest.length === 1 && method === 'POST') return joinGroup(request, env, group);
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
        return drawNames(env, group);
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
      default:
        throw new HttpError(404, 'Not found');
    }
  }

  if (seg === 'me' && sub === 'messages' && sub2 === undefined) {
    const p = await requireParticipant(request, env, group);
    if (method === 'GET') return listMyMessages(env, group, p);
    if (method === 'POST') return postMyMessage(request, env, group, p);
    throw new HttpError(405, 'Method not allowed');
  }

  throw new HttpError(404, 'Not found');
}

// ---------- retention sweep (cron trigger, see wrangler.jsonc) ----------

async function purgeExpired(env) {
  const days = Number(env.RETENTION_DAYS) > 0 ? Number(env.RETENTION_DAYS) : DEFAULT_RETENTION_DAYS;
  const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  const cutoffIso = cutoff.toISOString();
  const cutoffDate = cutoffIso.slice(0, 10);
  const removed = await db.purgeExpiredGroups(env.DB, cutoffDate, cutoffIso);
  if (removed) console.log(`Retention sweep removed ${removed} expired group(s)`);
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

async function handleApi(request, env) {
  try {
    return await routeApi(request, env);
  } catch (e) {
    if (e instanceof HttpError) return error(e.status, e.message);
    if (e instanceof ValidationError) return error(e.status || 400, e.message);
    console.error('Unhandled API error', e);
    return error(500, 'Something went wrong on our side');
  }
}

async function serveApp(request, env, base) {
  const url = new URL(request.url);
  if (url.pathname === '/api' || url.pathname.startsWith('/api/')) return handleApi(request, env);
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
  async fetch(request, env) {
    const url = new URL(request.url);
    const base = basePath(env);
    if (!base) return serveApp(request, env, '');

    if (url.pathname === base) {
      return Response.redirect(`${url.origin}${base}/${url.search}`, 301);
    }
    if (url.pathname.startsWith(`${base}/`)) {
      const inner = new URL(request.url);
      inner.pathname = url.pathname.slice(base.length);
      return serveApp(new Request(inner, request), env, base);
    }
    // Root mode for the Worker's own hostnames; anything else on a shared domain
    // that is outside the prefix belongs to the site behind it.
    const own = url.hostname.endsWith('.workers.dev') || url.hostname === 'localhost' || url.hostname === '127.0.0.1';
    return own ? serveApp(request, env, '') : fetch(request);
  },

  async scheduled(_event, env, ctx) {
    ctx.waitUntil(purgeExpired(env));
  },
};

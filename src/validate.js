// Input validation helpers. Each helper returns the cleaned value or throws a
// ValidationError (mapped to HTTP 400 by the router).

export class ValidationError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = 'ValidationError';
    this.status = status;
  }
}

export const LIMITS = Object.freeze({
  groupName: 80,
  budget: 60,
  description: 2000,
  participantName: 40,
  wishlist: 1000,
  messageBody: 500,
  giftTitle: 80,
  giftMessage: 2000,
  giftUrl: 1000,
  giftCode: 120,
  treeTitle: 80,
  treeSubtitle: 160,
  treeSender: 40,
  maxTreeGifts: 8,
  maxParticipants: 100,
  maxMessagesPerThread: 50,
  maxExclusions: 500,
  bodyBytes: 32 * 1024,
  maxFileBytes: 10 * 1024 * 1024,
  email: 254,
});

export const WRAP_STYLES = Object.freeze(['crimson', 'emerald', 'midnight', 'gold']);

export const FILE_EXTENSIONS = Object.freeze({
  'application/pdf': '.pdf',
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
});

const GROUP_ID_RE = /^[a-z0-9]{10}$/;
const PARTICIPANT_ID_RE = /^[A-Za-z0-9_-]{16}$/;
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
// Deliberately loose: something@something.tld. Deliverability is checked by the
// mail system, not by us; this only catches typos like a missing "@".
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// C0/C1 control characters except tab and newline.
const CONTROL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g;
// Unicode "format" characters: zero-width spaces/joiners, bidi overrides,
// BOM, soft hyphen, ... They are invisible, so they let two visually identical
// names coexist or make text render reversed. The zero-width joiner (U+200D)
// is exempt by default because emoji sequences need it.
const FORMAT_RE = /(?!‍)\p{Cf}/gu;
const ZWJ_RE = /‍/g;

/**
 * Normalize to NFC, collapse CRLF, strip control and format characters, trim.
 * @param {{keepJoiner?: boolean}} [opts] keepJoiner=false also strips U+200D
 */
export function cleanText(value, { keepJoiner = true } = {}) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw new ValidationError('Expected a string');
  let s = value
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .replace(CONTROL_RE, '')
    .replace(FORMAT_RE, '');
  if (!keepJoiner) s = s.replace(ZWJ_RE, '');
  return s.trim();
}

/**
 * Required text field: 1..max chars after trim.
 * @param {string} label used in error messages
 */
export function requiredText(value, label, max, opts) {
  const s = cleanText(value, opts);
  if (s.length === 0) throw new ValidationError(`${label} is required`);
  if ([...s].length > max) throw new ValidationError(`${label} must be at most ${max} characters`);
  return s;
}

/** Optional text field: returns null when empty, else 0..max chars. */
export function optionalText(value, label, max, opts) {
  if (value === undefined || value === null) return null;
  const s = cleanText(value, opts);
  if (s.length === 0) return null;
  if ([...s].length > max) throw new ValidationError(`${label} must be at most ${max} characters`);
  return s;
}

/** Single-line text (no newlines, no invisible joiners). */
export function singleLine(value, label, max, required = false) {
  const opts = { keepJoiner: false };
  const s = required ? requiredText(value, label, max, opts) : optionalText(value, label, max, opts);
  if (s === null) return null;
  const flat = s.replace(/\s*\n\s*/g, ' ');
  return flat;
}

/**
 * Comparison key for participant names: compatibility-normalized, lower-cased
 * in JS (SQLite's lower() is ASCII-only), whitespace collapsed.
 */
export function nameKey(name) {
  return String(name).normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * Keep the draw a secret: refuse exclusion sets that over-constrain it.
 * Every person must keep at least two possible giftees, and the total number
 * of pairs may not exceed half of all possible pairs.
 * Throws a ValidationError with status 422.
 */
export function checkExclusionLoad(participantIds, pairs) {
  const n = participantIds.length;
  if (!pairs.length) return;
  const maxPairs = Math.floor((n * (n - 1)) / 4);
  if (pairs.length > maxPairs) {
    throw new ValidationError(
      `Too many exclusions for ${n} people: at most ${maxPairs} pair${maxPairs === 1 ? '' : 's'}, otherwise the draw is no longer a secret`,
      422,
    );
  }
  const degree = new Map();
  for (const { aId, bId } of pairs) {
    degree.set(aId, (degree.get(aId) || 0) + 1);
    degree.set(bId, (degree.get(bId) || 0) + 1);
  }
  for (const id of participantIds) {
    if (n - 1 - (degree.get(id) || 0) < 2) {
      throw new ValidationError(
        'Everyone must keep at least two people they could draw; remove an exclusion or invite more people',
        422,
      );
    }
  }
}

/** Optional ISO date YYYY-MM-DD; returns null for empty. Validates the calendar date. */
export function optionalDate(value, label = 'Date') {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw new ValidationError(`${label} must be a string`);
  const s = value.trim();
  if (s === '') return null;
  const m = DATE_RE.exec(s);
  if (!m) throw new ValidationError(`${label} must be in YYYY-MM-DD format`);
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (y < 1970 || y > 2999) throw new ValidationError(`${label} year is out of range`);
  if (mo < 1 || mo > 12) throw new ValidationError(`${label} month is invalid`);
  const daysInMonth = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  if (d < 1 || d > daysInMonth) throw new ValidationError(`${label} day is invalid`);
  return s;
}

/** Today's date in UTC as YYYY-MM-DD. */
export function todayUtc(now = new Date()) {
  return now.toISOString().slice(0, 10);
}

/**
 * Optional ISO date that must be today (UTC) or later; returns null for empty.
 * `today` is injectable for tests.
 */
export function optionalFutureDate(value, label = 'Date', today = todayUtc()) {
  const s = optionalDate(value, label);
  if (s === null) return null;
  if (s < today) throw new ValidationError(`${label} cannot be in the past`);
  return s;
}

/**
 * Optional email address: trimmed, lower-cased, max 254 chars, simple x@y.z
 * check. Returns null for empty/null/undefined.
 */
export function optionalEmail(value, label = 'Email') {
  if (value === undefined || value === null) return null;
  const s = singleLine(value, label, LIMITS.email);
  if (s === null) return null;
  const email = s.toLowerCase();
  if (/\s/.test(email) || !EMAIL_RE.test(email)) {
    throw new ValidationError(`${label} does not look like an email address`);
  }
  return email;
}

/** Like optionalEmail, but a missing or empty value is an error (with `message`). */
export function requiredEmail(value, label = 'Email', message = `${label} is required`) {
  const email = optionalEmail(value, label);
  if (!email) throw new ValidationError(message);
  return email;
}

/** Wrapping paper theme for the 3D gift box; defaults to 'crimson'. */
export function wrapStyle(value) {
  if (value === undefined || value === null || value === '') return 'crimson';
  if (typeof value !== 'string') throw new ValidationError('Wrap style must be a string');
  const s = value.trim().toLowerCase();
  if (!WRAP_STYLES.includes(s)) {
    throw new ValidationError(`Wrap style must be one of: ${WRAP_STYLES.join(', ')}`);
  }
  return s;
}

/** Optional http(s) URL; rejects javascript:/data: and malformed links. */
export function optionalHttpUrl(value, label = 'Gift link', max = LIMITS.giftUrl) {
  if (value === undefined || value === null) return null;
  const s = singleLine(value, label, max, false);
  if (s === null) return null;
  let parsed;
  try {
    parsed = new URL(s);
  } catch {
    throw new ValidationError(`${label} must be a valid link starting with https:// or http://`);
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new ValidationError(`${label} must start with https:// or http://`);
  }
  if (!parsed.hostname) {
    throw new ValidationError(`${label} must include a host name`);
  }
  return parsed.href;
}

/** Validate 1..maxTreeGifts gift items for an "Under the Tree" showcase. */
export function treeGiftsPayload(value, { fileIndices = new Set(), existingFileIds = new Set() } = {}) {
  if (!Array.isArray(value)) throw new ValidationError('gifts must be an array');
  if (value.length === 0) throw new ValidationError('Add at least one gift');
  if (value.length > LIMITS.maxTreeGifts) {
    throw new ValidationError(`At most ${LIMITS.maxTreeGifts} gifts per showcase`);
  }
  return value.map((item, idx) => {
    if (!item || typeof item !== 'object') {
      throw new ValidationError(`Gift #${idx + 1} must be an object`);
    }
    const label = `Gift #${idx + 1}`;
    const id = item.id !== undefined && item.id !== null && item.id !== ''
      ? (isParticipantId(item.id) ? item.id : (() => { throw new ValidationError(`${label} id is invalid`); })())
      : null;
    const removeFile = Boolean(item.removeFile);
    const hasFile = fileIndices.has(idx) || (id !== null && existingFileIds.has(id) && !removeFile);
    const message = hasFile
      ? (optionalText(item.message, `${label} message`, LIMITS.giftMessage) ?? '')
      : requiredText(item.message, `${label} message`, LIMITS.giftMessage);
    return {
      id,
      recipientName: singleLine(item.recipientName, `${label} recipient name`, LIMITS.participantName, true),
      senderName: singleLine(item.senderName, `${label} sender name`, LIMITS.treeSender, false),
      title: singleLine(item.title, `${label} title`, LIMITS.giftTitle, false),
      message,
      giftCode: singleLine(item.giftCode, `${label} gift code`, LIMITS.giftCode, false),
      giftUrl: optionalHttpUrl(item.giftUrl, `${label} link`, LIMITS.giftUrl),
      wrapStyle: wrapStyle(item.wrapStyle),
      removeFile,
    };
  });
}

/**
 * Inspect the leading magic bytes of an uploaded file. Only PDF, PNG, JPEG,
 * and WebP are accepted (never HTML or SVG, preventing stored XSS).
 */
export function detectFileType(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 12) return null;
  // %PDF-
  if (
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  ) {
    return 'application/pdf';
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  // WebP: RIFF....WEBP
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

/** Clean a user-supplied filename and guarantee the extension matches the detected MIME type. */
export function sanitizeFileName(rawName, mimeType) {
  const ext = FILE_EXTENSIONS[mimeType] || '';
  const base = String(rawName || '')
    .split(/[\\/]/)
    .pop()
    .normalize('NFC')
    .replace(CONTROL_RE, '')
    .replace(FORMAT_RE, '')
    .replace(/["<>:|?*]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  let stem = base.replace(/\.[A-Za-z0-9]{1,8}$/, '').trim();
  if (!stem) stem = mimeType === 'application/pdf' ? 'gift-voucher' : 'gift-image';
  if ([...stem].length > 80) stem = [...stem].slice(0, 80).join('').trim();
  return `${stem}${ext}`;
}

/** Validate a File / Blob upload and return { bytes, mimeType, fileName, size }. */
export async function validateUploadedFile(file, label = 'Gift file') {
  if (!file || typeof file.arrayBuffer !== 'function') {
    throw new ValidationError(`${label} is invalid`);
  }
  if (Number(file.size) <= 0) {
    throw new ValidationError(`${label} is empty`);
  }
  if (Number(file.size) > LIMITS.maxFileBytes) {
    const mb = Math.round(LIMITS.maxFileBytes / (1024 * 1024));
    throw new ValidationError(`${label} is too large (max ${mb} MB)`);
  }
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  if (bytes.length === 0) throw new ValidationError(`${label} is empty`);
  if (bytes.length > LIMITS.maxFileBytes) {
    const mb = Math.round(LIMITS.maxFileBytes / (1024 * 1024));
    throw new ValidationError(`${label} is too large (max ${mb} MB)`);
  }
  const mimeType = detectFileType(bytes);
  if (!mimeType) {
    throw new ValidationError(`${label} must be a PDF, PNG, JPG, or WebP file`);
  }
  const fileName = sanitizeFileName(file.name, mimeType);
  return { bytes, mimeType, fileName, size: bytes.length };
}

/** Safe Content-Disposition header value (ASCII fallback + UTF-8 filename* per RFC 5987). */
export function contentDisposition(fileName, { download = false } = {}) {
  const mode = download ? 'attachment' : 'inline';
  const ascii = String(fileName || 'gift')
    .replace(/[^\x20-\x7E]/g, '_')
    .replace(/["\\;]/g, '_')
    .trim() || 'gift';
  const encoded = encodeURIComponent(String(fileName || 'gift'))
    .replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${mode}; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

export function isGroupId(value) {
  return typeof value === 'string' && GROUP_ID_RE.test(value);
}

export function isParticipantId(value) {
  return typeof value === 'string' && PARTICIPANT_ID_RE.test(value);
}

export function isToken(value) {
  return typeof value === 'string' && TOKEN_RE.test(value);
}

/** Parse body of a request as a JSON object; rejects arrays/primitives and oversized bodies. */
export async function readJsonBody(request, maxBytes = LIMITS.bodyBytes) {
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new ValidationError('Request body too large', 413);
  }
  const text = await request.text();
  if (new TextEncoder().encode(text).length > maxBytes) {
    throw new ValidationError('Request body too large', 413);
  }
  if (text.trim() === '') return {};
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new ValidationError('Invalid JSON body');
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ValidationError('Body must be a JSON object');
  }
  return parsed;
}

/** Validate exclusions payload: [{aId,bId}] with distinct ids. Returns normalized unique pairs. */
export function exclusionPairs(value, validIds) {
  if (!Array.isArray(value)) throw new ValidationError('exclusions must be an array');
  if (value.length > LIMITS.maxExclusions) {
    throw new ValidationError(`At most ${LIMITS.maxExclusions} exclusions allowed`);
  }
  const seen = new Set();
  const out = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') throw new ValidationError('Each exclusion must be an object');
    const { aId, bId } = item;
    if (!isParticipantId(aId) || !isParticipantId(bId)) {
      throw new ValidationError('Exclusion ids are invalid');
    }
    if (aId === bId) throw new ValidationError('An exclusion must name two different people');
    if (validIds && (!validIds.has(aId) || !validIds.has(bId))) {
      throw new ValidationError('Exclusion refers to someone not in this group');
    }
    const key = aId < bId ? `${aId}|${bId}` : `${bId}|${aId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(aId < bId ? { aId, bId } : { aId: bId, bId: aId });
  }
  return out;
}

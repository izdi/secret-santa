// Crypto helpers built on WebCrypto (available in Workers and modern Node).

const DEFAULT_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';

/**
 * Random string of `len` chars drawn uniformly from `alphabet`.
 * Uses rejection sampling to avoid modulo bias.
 */
export function randomId(len = 10, alphabet = DEFAULT_ALPHABET) {
  if (!Number.isInteger(len) || len <= 0) throw new Error('randomId: len must be a positive integer');
  if (typeof alphabet !== 'string' || alphabet.length < 2 || alphabet.length > 256) {
    throw new Error('randomId: alphabet must have 2..256 characters');
  }
  const n = alphabet.length;
  const limit = 256 - (256 % n); // largest multiple of n that fits in a byte
  let out = '';
  const buf = new Uint8Array(len * 2);
  while (out.length < len) {
    crypto.getRandomValues(buf);
    for (let i = 0; i < buf.length && out.length < len; i++) {
      if (buf[i] < limit) out += alphabet[buf[i] % n];
    }
  }
  return out;
}

/** 32 random bytes encoded as base64url (43 chars, no padding). */
export function randomToken() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return base64url(bytes);
}

export function base64url(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** SHA-256 of a UTF-8 string, as lowercase hex. */
export async function sha256Hex(str) {
  const data = new TextEncoder().encode(String(str));
  const digest = await crypto.subtle.digest('SHA-256', data);
  const bytes = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) hex += bytes[i].toString(16).padStart(2, '0');
  return hex;
}

/**
 * Constant-time string comparison. Always walks the full length of the longer
 * input so timing does not reveal where the first mismatch is.
 */
export function timingSafeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const len = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < len; i++) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return diff === 0;
}

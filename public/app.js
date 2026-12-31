/* Secret Santa - single page app.
   Sections: utils / DOM helper, API client, local storage, UI components,
   router, views (home, join, participant, admin, about, not found).
   Security: user content is only ever rendered through textContent
   (the h() helper); innerHTML is never used. Tokens live only in the
   URL path and in the Authorization header. */

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------
const STORE_KEY = 'ss:groups';
const TREES_STORE_KEY = 'ss:trees';
const OPENED_KEY = 'ss:opened';
const NOTES_POLL_MS = 20000;
const ADMIN_POLL_MS = 30000;
const WISHLIST_MAX = 1000;
const NOTE_MAX = 500;
const NOTE_THREAD_MAX = 50;
const NAME_MAX = 40;
const GROUP_NAME_MAX = 80;
const GIFT_TITLE_MAX = 80;
const GIFT_MESSAGE_MAX = 2000;
const GIFT_URL_MAX = 1000;
const GIFT_CODE_MAX = 120;
const TREE_TITLE_MAX = 80;
const TREE_SUBTITLE_MAX = 160;
const TREE_SENDER_MAX = 40;
const MAX_TREE_GIFTS = 8;
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const ALLOWED_FILE_ACCEPT = 'application/pdf,image/png,image/jpeg,image/webp,.pdf,.png,.jpg,.jpeg,.webp';
const REPO_URL = ''; // optional: public repository link shown in the footer

const WRAP_OPTIONS = [
  { id: 'crimson', label: 'Crimson & Gold' },
  { id: 'emerald', label: 'Pine & Gold' },
  { id: 'midnight', label: 'Midnight Star' },
  { id: 'gold', label: 'Golden Frost' },
];

// The app may live under a path prefix (the Worker rewrites <base href> to it).
// Every internal path goes through withBase(); the router strips it again.
const BASE = new URL(document.baseURI).pathname.replace(/\/+$/, '');
function withBase(path) {
  return `${BASE}${path.startsWith('/') ? path : `/${path}`}`;
}

// ---------------------------------------------------------------------------
// DOM helper
// ---------------------------------------------------------------------------
function h(tag, props, ...children) {
  const el = document.createElement(tag);
  if (props) {
    for (const [key, value] of Object.entries(props)) {
      if (value === null || value === undefined || value === false) continue;
      if (key === 'class') el.className = value;
      else if (key === 'text') el.textContent = String(value);
      else if (key === 'dataset') Object.assign(el.dataset, value);
      else if (key === 'style' && typeof value === 'object') Object.assign(el.style, value);
      else if (key.startsWith('on') && typeof value === 'function') el.addEventListener(key.slice(2).toLowerCase(), value);
      else if (value === true) el.setAttribute(key, '');
      else el.setAttribute(key, String(value));
    }
  }
  appendChildren(el, children);
  return el;
}

function appendChildren(el, children) {
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
}

function icon(name, extra = '') {
  return h('i', { class: `bi bi-${name}${extra ? ' ' + extra : ''}`, 'aria-hidden': 'true' });
}

function clear(el) {
  el.replaceChildren();
}

// ---------------------------------------------------------------------------
// API client (strictly follows docs/SPEC.md)
// ---------------------------------------------------------------------------
class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

async function request(method, path, { body, formData, token } = {}) {
  const headers = { Accept: 'application/json' };
  if (body !== undefined && !formData) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  let res;
  try {
    res = await fetch(withBase(path), {
      method,
      headers,
      body: formData || (body !== undefined ? JSON.stringify(body) : undefined),
      cache: 'no-store',
    });
  } catch {
    throw new ApiError(0, 'Network error. Please check your connection and try again.');
  }
  if (res.status === 204) return null;
  let data = null;
  const text = await res.text();
  if (text) {
    try { data = JSON.parse(text); } catch { data = null; }
  }
  if (!res.ok) {
    const msg = data && typeof data.error === 'string' ? data.error : `Request failed (${res.status})`;
    throw new ApiError(res.status, msg);
  }
  return data;
}

const enc = encodeURIComponent;

function buildMultipart(payload, filesMap) {
  const fd = new FormData();
  fd.append('payload', JSON.stringify(payload));
  if (filesMap) {
    for (const [key, file] of filesMap.entries()) {
      if (file) fd.append(key, file, file.name || 'gift');
    }
  }
  return fd;
}

const api = {
  getConfig: () => request('GET', '/api/config'),
  createGroup: (body) => request('POST', '/api/groups', { body }),
  getGroup: (id) => request('GET', `/api/groups/${enc(id)}`),
  join: (id, body) => request('POST', `/api/groups/${enc(id)}/participants`, { body }),
  // admin
  getAdmin: (id, token) => request('GET', `/api/groups/${enc(id)}/admin`, { token }),
  patchGroup: (id, token, body) => request('PATCH', `/api/groups/${enc(id)}`, { token, body }),
  removeParticipant: (id, token, pid) => request('DELETE', `/api/groups/${enc(id)}/participants/${enc(pid)}`, { token }),
  setExclusions: (id, token, exclusions) => request('PUT', `/api/groups/${enc(id)}/exclusions`, { token, body: { exclusions } }),
  draw: (id, token) => request('POST', `/api/groups/${enc(id)}/draw`, { token }),
  reset: (id, token) => request('POST', `/api/groups/${enc(id)}/reset`, { token }),
  deleteGroup: (id, token) => request('DELETE', `/api/groups/${enc(id)}`, { token }),
  // participant
  getMe: (id, token) => request('GET', `/api/groups/${enc(id)}/me`, { token }),
  patchMe: (id, token, body) => request('PATCH', `/api/groups/${enc(id)}/me`, { token, body }),
  getMessages: (id, token) => request('GET', `/api/groups/${enc(id)}/me/messages`, { token }),
  sendMessage: (id, token, thread, body) => request('POST', `/api/groups/${enc(id)}/me/messages`, { token, body: { thread, body } }),
  // gifts
  sendGift: (id, token, payload, file = null) => (
    file
      ? request('POST', `/api/groups/${enc(id)}/me/gift`, { token, formData: buildMultipart(payload, new Map([['file', file]])) })
      : request('POST', `/api/groups/${enc(id)}/me/gift`, { token, body: payload })
  ),
  patchGift: (id, token, payload, file = null) => (
    file
      ? request('PATCH', `/api/groups/${enc(id)}/me/gift`, { token, formData: buildMultipart(payload, new Map([['file', file]])) })
      : request('PATCH', `/api/groups/${enc(id)}/me/gift`, { token, body: payload })
  ),
  resendGift: (id, token) => request('POST', `/api/groups/${enc(id)}/me/gift/resend`, { token }),
  getGift: (id, token, { preview = false } = {}) => request('GET', `/api/groups/${enc(id)}/gift${preview ? '?preview=1' : ''}`, { token }),
  openGift: (id, token) => request('POST', `/api/groups/${enc(id)}/gift/open`, { token }),
  // standalone gift trees ("Under the Tree")
  createTree: (payload, filesMap = null) => (
    filesMap && filesMap.size > 0
      ? request('POST', '/api/trees', { formData: buildMultipart(payload, filesMap) })
      : request('POST', '/api/trees', { body: payload })
  ),
  getTree: (id, token) => request('GET', `/api/trees/${enc(id)}`, { token }),
  putTree: (id, token, payload, filesMap = null) => (
    filesMap && filesMap.size > 0
      ? request('PUT', `/api/trees/${enc(id)}`, { token, formData: buildMultipart(payload, filesMap) })
      : request('PUT', `/api/trees/${enc(id)}`, { token, body: payload })
  ),
  openTreeGift: (id, token, gid) => request('POST', `/api/trees/${enc(id)}/gifts/${enc(gid)}/open`, { token }),
  resetTree: (id, token) => request('POST', `/api/trees/${enc(id)}/reset`, { token }),
  deleteTree: (id, token) => request('DELETE', `/api/trees/${enc(id)}`, { token }),
};

// ---------------------------------------------------------------------------
// Server config: fetched once at boot (GET /api/config). Email fields only
// render when the server can send mail; when the request fails we assume it cannot.
// Group payloads also carry `emailEnabled`; when present it wins over the cache.
// ---------------------------------------------------------------------------
const config = { emailEnabled: false, filesEnabled: false };

async function loadConfig() {
  try {
    const data = await api.getConfig();
    config.emailEnabled = Boolean(data && data.emailEnabled === true);
    config.filesEnabled = Boolean(data && data.filesEnabled === true);
  } catch {
    config.emailEnabled = false;
    config.filesEnabled = false;
  }
}

function emailOn(group) {
  if (group && typeof group.emailEnabled === 'boolean') return group.emailEnabled;
  return config.emailEnabled;
}

/** Today as YYYY-MM-DD in UTC (the server validates draw dates against the UTC day). */
function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

// ---------------------------------------------------------------------------
// Local storage: ss:groups = [{groupId, name, role:'admin'|'participant', token}]
// ---------------------------------------------------------------------------
function loadGroups() {
  try {
    const list = JSON.parse(localStorage.getItem(STORE_KEY) || '[]');
    if (!Array.isArray(list)) return [];
    return list.filter((g) => g && typeof g.groupId === 'string' && typeof g.token === 'string'
      && (g.role === 'admin' || g.role === 'participant'));
  } catch {
    return [];
  }
}

function saveGroups(list) {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(list)); } catch { /* storage unavailable */ }
}

// One organizer entry per group; several participant entries per group are
// allowed (shared device), de-duplicated by token.
function rememberGroup(entry) {
  const list = loadGroups().filter((g) => !(g.groupId === entry.groupId && g.role === entry.role
    && (entry.role === 'admin' || g.token === entry.token)));
  list.unshift({ groupId: entry.groupId, name: String(entry.name || ''), role: entry.role, token: entry.token, participantName: entry.participantName || undefined });
  saveGroups(list.slice(0, 50));
}

/** Without `token`, forgets every entry of that role for the group. */
function forgetGroup(groupId, role, token) {
  saveGroups(loadGroups().filter((g) => !(g.groupId === groupId && g.role === role && (!token || g.token === token))));
}

function findGroup(groupId, role) {
  return loadGroups().find((g) => g.groupId === groupId && g.role === role) || null;
}

function updateGroupName(groupId, name) {
  const list = loadGroups();
  let changed = false;
  for (const g of list) if (g.groupId === groupId && g.name !== name) { g.name = name; changed = true; }
  if (changed) saveGroups(list);
}

// "Envelope opened" flag, keyed per group AND participant so two people
// sharing a browser each get their own reveal, AND per draw (drawnAt) so a
// reset + re-draw always starts with a sealed envelope.
function openedKey(groupId, participantId, drawnAt) {
  return `${groupId}:${participantId}:${drawnAt || ''}`;
}
function wasOpened(key) {
  try { return (JSON.parse(localStorage.getItem(OPENED_KEY) || '[]') || []).includes(key); } catch { return false; }
}
function markOpened(key, opened) {
  try {
    let list = JSON.parse(localStorage.getItem(OPENED_KEY) || '[]');
    if (!Array.isArray(list)) list = [];
    list = list.filter((id) => id !== key);
    if (opened) list.push(key);
    localStorage.setItem(OPENED_KEY, JSON.stringify(list.slice(-50)));
  } catch { /* ignore */ }
}

// Local storage for standalone "Under the Tree" showcases
function loadTrees() {
  try {
    const list = JSON.parse(localStorage.getItem(TREES_STORE_KEY) || '[]');
    if (!Array.isArray(list)) return [];
    return list.filter((t) => t && typeof t.treeId === 'string');
  } catch {
    return [];
  }
}

function saveTrees(list) {
  try { localStorage.setItem(TREES_STORE_KEY, JSON.stringify(list)); } catch { /* ignore */ }
}

function rememberTree(entry) {
  const existing = loadTrees().find((t) => t.treeId === entry.treeId) || {};
  const merged = {
    treeId: entry.treeId,
    title: String(entry.title || existing.title || 'Under the tree'),
    viewToken: entry.viewToken || existing.viewToken || undefined,
    editToken: entry.editToken || existing.editToken || undefined,
    giftCount: entry.giftCount ?? existing.giftCount ?? undefined,
  };
  const rest = loadTrees().filter((t) => t.treeId !== entry.treeId);
  rest.unshift(merged);
  saveTrees(rest.slice(0, 30));
}

function forgetTree(treeId) {
  saveTrees(loadTrees().filter((t) => t.treeId !== treeId));
}

function findTree(treeId) {
  return loadTrees().find((t) => t.treeId === treeId) || null;
}

/** Lazy QR code block helper (loads public/qr.js only when needed). */
function qrCodeSlot(text, opts = {}) {
  const slot = h('div', { class: 'qr-slot' });
  const qrUrl = new URL('qr.js', document.baseURI).href;
  import(qrUrl)
    .then((mod) => {
      if (slot.isConnected || true) slot.replaceChildren(mod.createQrBlock(text, opts));
    })
    .catch(() => { /* hide cleanly if unavailable */ });
  return slot;
}

function formatFileSize(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Reusable PDF / image file picker with drag-and-drop, size validation,
 * existing-file display, replace, and remove controls.
 */
function filePickerField({ id, existingFile = null, label = 'Attach PDF or image (optional)' }) {
  if (!config.filesEnabled) {
    return {
      el: null,
      getState: () => ({ file: null, removeFile: false, hasFile: Boolean(existingFile) }),
    };
  }
  let selectedFile = null;
  let removed = false;

  const input = h('input', {
    type: 'file',
    id,
    class: 'gift-file-input',
    accept: ALLOWED_FILE_ACCEPT,
  });
  const body = h('div', { class: 'gift-file-drop__body' });
  const drop = h('div', { class: 'gift-file-drop' }, input, body);

  function acceptFile(f) {
    if (!f) return;
    if (f.size > MAX_FILE_BYTES) {
      toast('File is too large (max 10 MB).', 'error');
      input.value = '';
      return;
    }
    selectedFile = f;
    removed = false;
    draw();
  }

  input.addEventListener('change', () => {
    if (input.files && input.files[0]) acceptFile(input.files[0]);
  });

  drop.addEventListener('dragover', (e) => {
    e.preventDefault();
    drop.classList.add('is-dragover');
  });
  drop.addEventListener('dragleave', () => drop.classList.remove('is-dragover'));
  drop.addEventListener('drop', (e) => {
    e.preventDefault();
    drop.classList.remove('is-dragover');
    if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]) {
      acceptFile(e.dataTransfer.files[0]);
    }
  });

  function draw() {
    clear(body);
    const active = selectedFile
      ? { name: selectedFile.name, type: selectedFile.type, size: selectedFile.size, isNew: true }
      : (!removed && existingFile ? { ...existingFile, isNew: false } : null);

    if (!active) {
      const pickBtn = h('button', { type: 'button', class: 'btn btn-outline-success btn-sm' },
        icon('file-earmark-arrow-up', 'me-1'), 'Choose PDF / image');
      pickBtn.addEventListener('click', () => input.click());
      body.append(
        h('div', { class: 'd-flex align-items-center justify-content-between flex-wrap gap-2' },
          h('div', { class: 'small text-muted' },
            icon('file-earmark-pdf', 'me-1 text-danger'),
            'PDF, PNG, JPG or WebP · up to 10 MB (drop file here or pick)'),
          pickBtn));
      return;
    }

    const isPdf = active.type === 'application/pdf' || /\.pdf$/i.test(active.name || '');
    const replaceBtn = h('button', { type: 'button', class: 'btn btn-sm btn-outline-secondary' }, 'Replace');
    replaceBtn.addEventListener('click', () => input.click());
    const removeBtn = h('button', { type: 'button', class: 'btn btn-sm btn-outline-danger' }, icon('x-lg'));
    removeBtn.setAttribute('aria-label', 'Remove attached file');
    removeBtn.addEventListener('click', () => {
      selectedFile = null;
      removed = true;
      input.value = '';
      draw();
    });

    body.append(
      h('div', { class: 'd-flex align-items-center justify-content-between flex-wrap gap-2' },
        h('div', { class: 'd-flex align-items-center gap-2 min-w-0' },
          icon(isPdf ? 'file-earmark-pdf-fill' : 'file-earmark-image-fill', isPdf ? 'fs-4 text-danger' : 'fs-4 text-success'),
          h('div', { class: 'min-w-0' },
            h('div', { class: 'fw-bold text-truncate', text: active.name }),
            h('div', { class: 'small text-muted', text: `${formatFileSize(active.size)}${active.isNew ? ' · ready to upload' : ' · attached'}` }))),
        h('div', { class: 'd-flex align-items-center gap-2' }, replaceBtn, removeBtn)));
  }

  draw();
  return {
    el: h('div', { class: 'mb-3' },
      h('label', { class: 'form-label fw-bold', for: id, text: label }),
      drop),
    getState: () => ({
      file: selectedFile,
      removeFile: removed && Boolean(existingFile) && !selectedFile,
      hasFile: Boolean(selectedFile || (existingFile && !removed)),
    }),
  };
}

/** Festive attachment card (PDF open/download + inline image preview + scannable QR code). */
function giftFileRevealBlock({ file, fileUrl, showQr = true }) {
  if (!file || !fileUrl) return null;
  const isPdf = file.type === 'application/pdf';
  const isImage = typeof file.type === 'string' && file.type.startsWith('image/');
  const downloadUrl = `${fileUrl}${fileUrl.includes('?') ? '&' : '?'}download=1`;

  return h('div', { class: 'gift-file-reveal mt-3' },
    isImage ? h('div', { class: 'gift-file-preview-wrap mb-3 text-center' },
      h('img', { class: 'gift-file-preview', src: fileUrl, alt: file.name || 'Gift image' })) : null,
    h('div', { class: 'gift-pdf-card' },
      h('div', { class: 'd-flex align-items-center gap-3 mb-3' },
        h('div', { class: `gift-pdf-card__icon${isPdf ? '' : ' gift-pdf-card__icon--img'}` },
          icon(isPdf ? 'file-earmark-pdf-fill' : 'file-earmark-image-fill')),
        h('div', { class: 'min-w-0 text-start' },
          h('div', { class: 'fw-bold text-truncate', text: file.name || (isPdf ? 'Gift PDF' : 'Gift image') }),
          h('div', { class: 'small text-muted', text: `${isPdf ? 'PDF document' : 'Image'} · ${formatFileSize(file.size)}` }))),
      h('div', { class: 'd-flex flex-wrap gap-2' },
        h('a', {
          class: 'btn btn-primary flex-grow-1',
          href: fileUrl,
          target: '_blank',
          rel: 'noopener noreferrer',
        }, icon(isPdf ? 'file-earmark-pdf' : 'eye', 'me-2'), isPdf ? 'Open PDF' : 'Open image'),
        h('a', {
          class: 'btn btn-outline-success',
          href: downloadUrl,
          download: file.name || '',
        }, icon('download', 'me-1'), 'Download'))),
    showQr ? h('div', { class: 'mt-3 text-center' },
      qrCodeSlot(fileUrl, {
        caption: isPdf ? 'Scan with your phone to get this PDF' : 'Scan with your phone to open image',
        size: 184,
      })) : null);
}

// ---------------------------------------------------------------------------
// UI components
// ---------------------------------------------------------------------------
function toast(message, type = 'success') {
  const container = document.getElementById('toasts');
  const iconName = type === 'error' ? 'exclamation-octagon-fill' : 'check-circle-fill';
  const el = h('div', { class: `toast ss-toast ss-toast--${type}`, role: type === 'error' ? 'alert' : 'status', 'aria-live': type === 'error' ? 'assertive' : 'polite', 'aria-atomic': 'true' },
    h('div', { class: 'd-flex' },
      h('div', { class: 'toast-body' }, icon(iconName), h('span', { text: message })),
      h('button', { type: 'button', class: 'btn-close me-2 m-auto', 'data-bs-dismiss': 'toast', 'aria-label': 'Close' }),
    ));
  container.append(el);
  if (window.bootstrap && window.bootstrap.Toast) {
    const t = new window.bootstrap.Toast(el, { delay: type === 'error' ? 6000 : 3500 });
    el.addEventListener('hidden.bs.toast', () => el.remove());
    t.show();
  } else {
    el.classList.add('show');
    setTimeout(() => el.remove(), 4000);
  }
}

/**
 * Inline confirmation: the clicked button is swapped in place for a small
 * question block ("Really draw? Yes / Cancel"). No modal, no window.confirm,
 * works without Bootstrap JS. Resolves to true/false and puts the button back.
 */
function inlineConfirm(trigger, { question, detail = '', confirmText = 'Yes', danger = false, requireText = null }) {
  return new Promise((resolve) => {
    let input = null;
    const yes = h('button', { type: 'button', class: `btn ${danger ? 'btn-danger' : 'btn-primary'}` }, confirmText);
    const no = h('button', { type: 'button', class: 'btn btn-outline-secondary' }, 'Cancel');
    const box = h('div', { class: `inline-confirm${danger ? ' inline-confirm--danger' : ''}`, role: 'group', 'aria-label': question },
      h('p', { class: `fw-bold ${detail ? 'mb-1' : 'mb-2'}`, text: question }),
      detail ? h('p', { class: 'small mb-2', text: detail }) : null);
    if (requireText) {
      yes.disabled = true;
      input = h('input', { type: 'text', class: 'form-control mb-2', 'aria-label': `Type ${requireText} to confirm`, autocomplete: 'off', autocapitalize: 'characters', placeholder: `Type ${requireText} to confirm` });
      input.addEventListener('input', () => { yes.disabled = input.value.trim() !== requireText; });
      box.append(input);
    }
    box.append(h('div', { class: 'd-flex flex-wrap gap-2' }, yes, no));
    let done = false;
    const finish = (result) => {
      if (done) return;
      done = true;
      box.replaceWith(trigger);
      if (!result) trigger.focus();
      resolve(result);
    };
    yes.addEventListener('click', () => finish(true));
    no.addEventListener('click', () => finish(false));
    box.addEventListener('keydown', (e) => { if (e.key === 'Escape') finish(false); });
    trigger.replaceWith(box);
    (input || yes).focus();
  });
}

/** Native share sheet when available, clipboard otherwise. */
async function shareLink(url, { title, text, copiedMessage = 'Link copied' } = {}) {
  if (navigator.share) {
    try {
      await navigator.share({ title, text, url });
      return true;
    } catch (err) {
      if (err && err.name === 'AbortError') return false; // user closed the sheet
    }
  }
  const ok = await copyText(url);
  toast(ok ? copiedMessage : 'Could not copy automatically. Use the link field and copy it by hand.', ok ? 'success' : 'error');
  return ok;
}

async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch { /* fall through */ }
  try {
    const ta = h('textarea', { 'aria-hidden': 'true', style: { position: 'fixed', opacity: '0', top: '0', left: '0' } });
    ta.value = text;
    document.body.append(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

/** The link as small selectable text. Tapping/clicking any .link-text copies it (see the delegate below). */
function linkText(url, label = 'Link') {
  return h('p', { class: 'link-text', tabindex: '0', title: 'Tap to copy', 'aria-label': `${label}: ${url}. Tap to copy.`, text: url });
}

async function copyLinkText(el) {
  const ok = await copyText(el.textContent.trim());
  toast(ok ? 'Link copied' : 'Could not copy automatically. Select the link and copy it by hand.', ok ? 'success' : 'error');
}
document.addEventListener('click', (e) => {
  const el = e.target.closest('.link-text');
  if (el) copyLinkText(el);
});
document.addEventListener('keydown', (e) => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target instanceof Element && e.target.classList.contains('link-text')) {
    e.preventDefault();
    copyLinkText(e.target);
  }
});

function pill(text, variant = '') {
  return h('span', { class: `calendar-door__day${variant ? ' calendar-door__day--' + variant : ''}`, text });
}

function statusPill(status) {
  if (status === 'drawn') return pill('Drawn', 'gold');
  return pill('Open', 'red');
}

function door(variant, ...children) {
  const classes = ['calendar-door'];
  for (const v of String(variant || '').split(' ').filter(Boolean)) classes.push(`calendar-door--${v}`);
  return h('div', { class: classes.join(' ') }, children);
}

function panel(...children) {
  return h('section', { class: 'page-panel' }, children);
}

function spinner(label = 'Loading…') {
  return h('div', { class: 'spinner-wrap', role: 'status' },
    h('div', { class: 'spinner-border text-light', 'aria-hidden': 'true' }),
    h('div', { class: 'mt-2', text: label }));
}

function alertBox(type, ...children) {
  return h('div', { class: `alert alert-${type}`, role: type === 'danger' ? 'alert' : 'status' }, children);
}

function errorPanel(title, message, { backHome = true } = {}) {
  return panel(
    h('h1', { text: title }),
    h('p', { class: 'lead', text: message }),
    backHome ? h('a', { class: 'btn btn-primary', href: withBase('/') }, icon('house', 'me-1'), 'Back to home') : null,
  );
}

function formatDate(iso) {
  if (!iso) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, { weekday: 'short', year: 'numeric', month: 'long', day: 'numeric' });
}

function formatDateTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/** Budget / exchange date / notes; `extra` adds more <li> rows (e.g. the draw mode). */
function groupMeta(group, extra = []) {
  const items = [];
  if (group.budget) items.push(h('li', null, icon('cash-coin'), h('span', null, h('strong', null, 'Budget: '), h('span', { text: group.budget }))));
  if (group.exchangeDate) items.push(h('li', null, icon('calendar-event'), h('span', null, h('strong', null, 'Exchange: '), h('span', { text: formatDate(group.exchangeDate) }))));
  for (const row of extra) if (row) items.push(row);
  if (group.description) items.push(h('li', null, icon('card-text'), h('span', { class: 'wishlist-text border-0 p-0 bg-transparent', text: group.description })));
  if (!items.length) return h('p', { class: 'muted-note mb-0', text: 'No budget or date set yet.' });
  return h('ul', { class: 'meta-list' }, items);
}

function metaRow(iconName, label, value, separator = ': ') {
  return h('li', null, icon(iconName), h('span', null, h('strong', null, `${label}${separator}`), h('span', { text: value })));
}

/** Optional email input with a one-line hint underneath. Font size stays >= 16px via .form-control. */
function emailField({ id, label, value = '', hint, autocomplete = 'email', required = false }) {
  const input = h('input', { type: 'email', class: 'form-control', id, maxlength: 254, autocomplete, inputmode: 'email', autocapitalize: 'off', spellcheck: 'false', placeholder: 'name@example.com', required: required || null, 'aria-describedby': `${id}Hint` });
  input.value = value || '';
  return {
    el: h('div', { class: 'mb-3' },
      h('label', { class: 'form-label fw-bold', for: id }, `${label} `, required ? h('span', { class: 'text-danger', 'aria-hidden': 'true' }, '*') : null),
      input,
      h('div', { class: 'form-text', id: `${id}Hint`, text: hint })),
    input,
    value: () => input.value.trim().toLowerCase(),
  };
}

function textareaWithCounter({ id, label, value = '', max, rows = 4, placeholder = '', required = false }) {
  const ta = h('textarea', { class: 'form-control', id, rows, maxlength: max, placeholder, required: required || null });
  ta.value = value;
  const count = h('span', { class: 'char-count', text: `${ta.value.length} / ${max}` });
  ta.addEventListener('input', () => { count.textContent = `${ta.value.length} / ${max}`; });
  return {
    el: h('div', { class: 'mb-3' },
      h('div', { class: 'd-flex justify-content-between align-items-end' }, h('label', { class: 'form-label fw-bold', for: id, text: label }), count),
      ta),
    textarea: ta,
    count,
  };
}

const savedChildren = new WeakMap();
function setBusy(button, busy, busyLabel) {
  if (busy) {
    if (!savedChildren.has(button)) savedChildren.set(button, Array.from(button.childNodes));
    const label = busyLabel === undefined ? button.textContent.trim() : busyLabel;
    button.disabled = true;
    button.replaceChildren(h('span', { class: 'spinner-border spinner-border-sm' + (label ? ' me-2' : ''), 'aria-hidden': 'true' }), label);
  } else {
    button.disabled = false;
    const saved = savedChildren.get(button);
    if (saved) { button.replaceChildren(...saved); savedChildren.delete(button); }
  }
}

function absoluteUrl(path) {
  return `${location.origin}${withBase(path)}`;
}

function wishlistBlock(text, emptyText) {
  if (text && text.trim()) return h('pre', { class: 'wishlist-text', text });
  return h('p', { class: 'muted-note mb-0', text: emptyText });
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------
const ID_RE = '([a-z0-9]{4,32})';
const TOKEN_RE = '([A-Za-z0-9_-]{16,128})';
const routes = [
  { pattern: /^\/$/i, view: homeView, keys: [] },
  { pattern: /^\/about\/?$/i, view: aboutView, keys: [] },
  { pattern: /^\/tree\/?$/i, view: treeCreateView, keys: [] },
  { pattern: new RegExp(`^/tree/${ID_RE}/edit/${TOKEN_RE}/?$`), view: treeEditView, keys: ['id', 'token'] },
  { pattern: new RegExp(`^/tree/${ID_RE}/${TOKEN_RE}/?$`), view: treeDisplayView, keys: ['id', 'token'] },
  { pattern: new RegExp(`^/g/${ID_RE}/?$`, 'i'), view: joinView, keys: ['id'] },
  { pattern: new RegExp(`^/g/${ID_RE}/p/${TOKEN_RE}/?$`), view: participantView, keys: ['id', 'token'] },
  { pattern: new RegExp(`^/g/${ID_RE}/gift/${TOKEN_RE}/?$`), view: giftView, keys: ['id', 'token'] },
  { pattern: new RegExp(`^/g/${ID_RE}/admin/${TOKEN_RE}/?$`), view: adminView, keys: ['id', 'token'] },
];

const appRoot = document.getElementById('app');
let renderSeq = 0;
let cleanups = [];

function onCleanup(fn) {
  cleanups.push(fn);
}

function runCleanups() {
  const fns = cleanups;
  cleanups = [];
  notesCleanups = [];
  for (const fn of fns) { try { fn(); } catch { /* ignore */ } }
}

function setTitle(part) {
  document.title = part ? `${part} · Secret Santa` : 'Secret Santa';
}

async function render() {
  const seq = ++renderSeq;
  runCleanups();
  document.body.classList.remove('is-gift-page');
  const path = appPath(location.pathname);
  let match = null;
  for (const route of routes) {
    const m = route.pattern.exec(path);
    if (m) {
      const params = {};
      route.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]); });
      match = { route, params };
      break;
    }
  }
  appRoot.replaceChildren(spinner());
  setTitle('');
  let el;
  try {
    el = match ? await match.route.view(match.params) : notFoundView();
  } catch (err) {
    console.error(err);
    el = errorPanel('Something went wrong', err instanceof ApiError ? err.message : 'Unexpected error. Please try again.');
  }
  if (seq !== renderSeq) return; // a newer navigation happened meanwhile
  appRoot.replaceChildren(el);
  if (location.hash) {
    jumpToHash(location.hash);
  } else {
    window.scrollTo(0, 0);
  }
}

// Path inside the app: the current pathname with the base prefix removed.
function appPath(pathname) {
  let path = pathname.replace(/\/{2,}/g, '/');
  if (BASE && (path === BASE || path.startsWith(`${BASE}/`))) path = path.slice(BASE.length);
  return path || '/';
}

// "#create" is the navbar button: on the home page it just brings the group
// name field into view and focuses it (no second "Create a group" screen).
function jumpToHash(hash) {
  const target = document.getElementById(hash.slice(1));
  if (!target) return false;
  target.scrollIntoView({ block: 'start' });
  const field = target.matches('input, textarea') ? target : (hash === '#create' ? target.querySelector('#groupName') : null);
  if (field) field.focus({ preventScroll: true });
  return true;
}

function navigate(to, { replace = false } = {}) {
  const href = withBase(to);
  if (replace) history.replaceState({}, '', href);
  else history.pushState({}, '', href);
  render();
}

document.addEventListener('click', (e) => {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const a = e.target.closest('a[href]');
  if (!a || a.target === '_blank' || a.hasAttribute('download') || a.getAttribute('rel') === 'external') return;
  const url = new URL(a.href, location.href);
  if (url.origin !== location.origin) return;
  if (BASE && url.pathname !== BASE && !url.pathname.startsWith(`${BASE}/`)) return;
  if (appPath(url.pathname).startsWith('/api/')) return;
  e.preventDefault();
  const same = url.pathname === location.pathname && url.search === location.search;
  if (same && url.hash) {
    history.replaceState({}, '', url.pathname + url.search + url.hash);
    // The target can be gone (e.g. the create form was replaced by the "Created"
    // panel): rebuild the view so the button never silently does nothing.
    if (!jumpToHash(url.hash)) render();
    return;
  }
  if (same) { window.scrollTo(0, 0); return; }
  navigate(appPath(url.pathname) + url.search + url.hash);
});

window.addEventListener('popstate', render);

// ---------------------------------------------------------------------------
// View: Home
// ---------------------------------------------------------------------------
function homeView() {
  setTitle('');
  // Hero and create form are ONE panel: the only action on this screen is "Create group".
  const myGroups = myGroupsSection();
  const create = createGroupSection({ onCreated: myGroups.refresh });
  const steps = panel(
    h('h2', { class: 'mb-3' }, icon('stars', 'me-2'), 'How it works'),
    h('div', { class: 'door-grid' },
      door('hover', pill('Step 1', 'red'), h('div', { class: 'calendar-door__num mt-2' }, '1'),
        h('h3', { class: 'calendar-door__title', text: 'Create a group' }),
        h('p', { class: 'mb-0', text: 'Name it and you get a private organizer link.' })),
      door('green hover', pill('Step 2'), h('div', { class: 'calendar-door__num mt-2' }, '2'),
        h('h3', { class: 'calendar-door__title', text: 'Invite people' }),
        h('p', { class: 'mb-0', text: 'Share the join link; everyone adds their own name and wishlist.' })),
      door('hover', pill('Step 3', 'red'), h('div', { class: 'calendar-door__num mt-2' }, '3'),
        h('h3', { class: 'calendar-door__title', text: 'Draw names' }),
        h('p', { class: 'mb-0', text: 'Press Draw and each person opens their envelope.' }))));
  const treePromo = panel(
    h('div', { class: 'd-flex flex-wrap align-items-center justify-content-between gap-3' },
      h('div', null,
        pill('New · No draw needed', 'gold'),
        h('h2', { class: 'mt-2 mb-1' }, icon('tree-fill', 'me-2'), 'Gifts under the tree (iPad mode)'),
        h('p', { class: 'mb-0 text-muted', text: 'Place 2 or more interactive 3D gift boxes on an iPad under your Christmas tree — with names on each tag, custom "From" signatures, and scannable QR codes.' })),
      h('a', { class: 'btn btn-success btn-lg', href: withBase('/tree') }, icon('gift-fill', 'me-2'), 'Set up gifts under the tree')));
  return h('div', null, create, myGroups.el, treePromo, steps);
}

// Returns { el, refresh }: `el` is an always-present host so the list can appear
// (or refresh) after a group is created on this page without re-rendering it.
function myGroupsSection() {
  const host = h('div');
  const list = h('div', { class: 'door-grid' });
  const section = panel(h('h2', { class: 'mb-3' }, icon('bookmark-heart', 'me-2'), 'My groups'),
    h('p', { class: 'text-muted small', text: 'Saved in this browser only. Clearing site data removes them - keep your links somewhere safe too.' }),
    list);
  const renderList = () => {
    clear(list);
    const current = loadGroups();
    if (!current.length) { section.remove(); return; }
    if (!section.isConnected) host.append(section);
    for (const g of current) {
      const href = withBase(g.role === 'admin' ? `/g/${enc(g.groupId)}/admin/${enc(g.token)}` : `/g/${enc(g.groupId)}/p/${enc(g.token)}`);
      const forget = h('button', { type: 'button', class: 'btn btn-sm btn-outline-secondary btn-icon', 'aria-label': `Forget ${g.name || 'group'}`, title: 'Forget this group' }, icon('x-lg'));
      forget.addEventListener('click', async () => {
        const ok = await inlineConfirm(forget, { question: 'Forget this group?', detail: 'This only removes it from this browser. The link keeps working if you saved it elsewhere.', confirmText: 'Forget' });
        if (ok) { forgetGroup(g.groupId, g.role, g.token); renderList(); }
      });
      list.append(door(g.role === 'admin' ? 'hover' : 'green hover',
        h('div', { class: 'd-flex flex-wrap justify-content-between align-items-start gap-2' },
          g.role === 'admin' ? pill('Organizer', 'red') : pill('Participant'), forget),
        h('h3', { class: 'calendar-door__title', text: g.name || 'Secret Santa group' }),
        g.participantName ? h('p', { class: 'small text-muted mb-2', text: `Joined as ${g.participantName}` }) : null,
        h('a', { class: 'btn w-100 ' + (g.role === 'admin' ? 'btn-primary' : 'btn-success'), href }, icon('box-arrow-in-right', 'me-1'), g.role === 'admin' ? 'Open organizer page' : 'Open my page')));
    }
  };
  renderList();
  return { el: host, refresh: renderList };
}

// Only the group name is visible by default; budget, date and notes sit behind
// an "Add details" disclosure (opened when editing an existing group).
function groupDetailsFields(group = {}, { open = false, flat = false } = {}) {
  const name = h('input', { type: 'text', class: 'form-control form-control-lg', id: 'groupName', required: true, maxlength: GROUP_NAME_MAX, placeholder: 'Family Christmas 2026', autocomplete: 'off' });
  name.value = group.name || '';
  const budget = h('input', { type: 'text', class: 'form-control', id: 'groupBudget', maxlength: 60, placeholder: 'e.g. around 25 EUR' });
  budget.value = group.budget || '';
  const date = h('input', { type: 'date', class: 'form-control', id: 'groupDate' });
  date.value = group.exchangeDate || '';
  const desc = textareaWithCounter({ id: 'groupDesc', label: 'Notes / rules (optional)', value: group.description || '', max: 1000, rows: 3, placeholder: 'Where and when we meet, house rules, anything else…' });

  // Automatic draw: a date (UTC day) on which the server draws names by itself.
  // Locked once names are drawn (the server answers 409 then).
  const drawn = group.status === 'drawn';
  const drawDate = h('input', { type: 'date', class: 'form-control', id: 'groupDrawDate', min: todayIso(), disabled: drawn || null, 'aria-describedby': 'groupDrawDateHint' });
  drawDate.value = group.drawDate || '';
  const drawField = h('div', { class: 'mb-3' },
    h('label', { class: 'form-label fw-bold', for: 'groupDrawDate', text: 'Draw names automatically on (optional)' }),
    drawDate,
    h('div', { class: 'form-text', id: 'groupDrawDateHint', text: drawn ? 'Names are already drawn.' : 'Leave empty to press the button yourself.' }));

  // Organizer email: required whenever the server can send mail (it is how the
  // organizer gets their link back), so it sits next to the group name.
  const withEmail = emailOn(group);
  const email = withEmail ? emailField({
    id: 'groupEmail',
    label: 'Your email',
    required: true,
    value: group.organizerEmail || '',
    hint: flat ? "We'll tell you when names are drawn." : "We'll send you the organizer link and tell you when names are drawn.",
  }) : null;

  const detailFields = [
    h('div', { class: 'row g-3' },
      h('div', { class: 'col-sm-6 mb-3' }, h('label', { class: 'form-label fw-bold', for: 'groupBudget', text: 'Budget (optional)' }), budget),
      h('div', { class: 'col-sm-6 mb-3' }, h('label', { class: 'form-label fw-bold', for: 'groupDate', text: 'Exchange date (optional)' }), date)),
    drawField,
    desc.el,
  ];
  const el = h('div', null,
    h('div', { class: 'mb-3' }, h('label', { class: 'form-label fw-bold', for: 'groupName' }, 'Group name ', h('span', { class: 'text-danger', 'aria-hidden': 'true' }, '*')), name),
    email ? email.el : null,
    // flat: fields rendered directly (edit form); otherwise behind a collapsed "Add details" disclosure
    flat ? detailFields : h('details', { class: 'field-disclosure mb-3', open: open || null },
      h('summary', null, icon('plus-circle', 'me-1'), 'Add details (budget, dates, rules)'),
      h('div', { class: 'mt-2' }, detailFields)));
  const values = () => {
    const out = {
      name: name.value.trim(),
      budget: budget.value.trim() || null,
      exchangeDate: date.value || null,
      description: desc.textarea.value.trim() || null,
    };
    // drawDate is left out once drawn (the server would refuse the change).
    if (!drawn) out.drawDate = drawDate.value || null;
    if (email && (email.value() || group.organizerEmail)) out.organizerEmail = email.value() || null;
    return out;
  };
  return { el, values, name, email: email ? email.input : null, needsEmail: Boolean(email) };
}

function createGroupSection({ onCreated } = {}) {
  const fields = groupDetailsFields();
  const submit = h('button', { type: 'submit', class: 'btn btn-primary btn-lg w-100' }, icon('gift', 'me-1'), 'Create group');
  const form = h('form', { novalidate: true, 'aria-label': 'Create a group' }, fields.el, submit);
  const section = panel(
    h('div', { class: 'hero', id: 'create' },
      h('img', { class: 'hero__art mb-2', src: withBase('/images/gift.svg'), alt: '', width: 96, height: 96 }),
      h('h1', { class: 'display-6', text: 'Secret Santa, the easy way' }),
      h('p', { class: 'lead', text: config.emailEnabled
        ? 'Create a group, share one link, everyone draws a name. No accounts needed.'
        : 'Create a group, share one link, everyone draws a name. No accounts, no email.' }),
      form));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const body = fields.values();
    if (!body.name) { fields.name.focus(); toast('Please give your group a name.', 'error'); return; }
    if (fields.needsEmail && !body.organizerEmail) { fields.email.focus(); toast('Please add your email so we can send you the organizer link.', 'error'); return; }
    // Optional fields are simply left out of the create request.
    if (!body.drawDate) delete body.drawDate;
    if (!body.organizerEmail) delete body.organizerEmail;
    setBusy(submit, true, 'Creating…');
    try {
      const data = await api.createGroup(body);
      rememberGroup({ groupId: data.group.id, name: data.group.name, role: 'admin', token: data.adminToken });
      toast('Group created!');
      section.replaceWith(adminLinkCreatedSection(data.group, data.adminToken, { emailed: Boolean(body.organizerEmail) && emailOn(data.group) }));
      if (onCreated) onCreated();
      window.scrollTo({ top: 0 });
    } catch (err) {
      toast(err.message, 'error');
      setBusy(submit, false);
    }
  });
  return section;
}

function adminLinkCreatedSection(group, adminToken, { emailed = false } = {}) {
  const adminPath = `/g/${enc(group.id)}/admin/${enc(adminToken)}`;
  const url = absoluteUrl(adminPath);
  const save = h('button', { type: 'button', class: 'btn btn-primary btn-lg w-100 mb-2' }, icon(navigator.share ? 'share' : 'clipboard', 'me-1'), 'Save organizer link');
  save.addEventListener('click', () => shareLink(url, { title: `Organizer link - ${group.name}`, text: 'My Secret Santa organizer link (keep it private)', copiedMessage: 'Organizer link copied - paste it somewhere safe' }));
  return panel(
    h('div', { class: 'd-flex align-items-center flex-wrap gap-2 mb-2' }, pill('Created', 'gold'), h('h2', { class: 'mb-0', text: group.name })),
    h('p', { class: 'warning-box mb-3' }, icon('exclamation-triangle-fill', 'me-1'), h('strong', null, 'Save this organizer link'), ', it is the only way to manage the group.',
      emailed ? ' We also sent it to your email.' : null),
    group.drawDate ? h('p', { class: 'small text-muted mb-3' }, icon('shuffle', 'me-1'), `Names will be drawn automatically on ${formatDate(group.drawDate)} once at least 3 people have joined.`) : null,
    save,
    linkText(url, 'Organizer link'),
    h('a', { class: 'btn btn-outline-success w-100 mt-3', href: withBase(adminPath) }, icon('sliders', 'me-1'), 'Open organizer page'));
}

// ---------------------------------------------------------------------------
// View: About
// ---------------------------------------------------------------------------
function aboutView() {
  setTitle('How it works');
  return h('div', null,
    panel(h('h1', { text: 'How it works' }),
      h('div', { class: 'door-grid' },
        door('', pill('Step 1', 'red'), h('h3', { class: 'calendar-door__title', text: 'Organizer creates a group' }),
          h('p', { class: 'mb-0', text: 'Name, budget, date, rules. The organizer receives a private organizer link (shown once) and a public join link.' })),
        door('green', pill('Step 2'), h('h3', { class: 'calendar-door__title', text: 'Everyone joins' }),
          h('p', { class: 'mb-0', text: 'Participants open the join link, type their name and an optional wishlist, and get a personal link to come back to later.' })),
        door('', pill('Step 3', 'red'), h('h3', { class: 'calendar-door__title', text: 'Draw names' }),
          h('p', { class: 'mb-0', text: 'The organizer may add exclusions (pairs who should not draw each other) and presses Draw. Needs at least 3 people. Joining closes after the draw.' })),
        door('solved', pill('Reveal', 'gold'), h('h3', { class: 'calendar-door__title', text: 'Open your envelope' }),
          h('p', { class: 'mb-0', text: 'Each participant opens their personal link to find out who they are gifting, plus that person\'s wishlist.' })),
        door('blue', pill('Notes', 'grey'), h('h3', { class: 'calendar-door__title', text: 'Anonymous notes' }),
          h('p', { class: 'mb-0', text: 'Ask your giftee a question ("socks or scarf?") anonymously. They can answer their Secret Santa without learning who it is.' })),
        door('locked', pill('Secret', 'grey'), h('h3', { class: 'calendar-door__title', text: 'Even from the organizer' }),
          h('p', { class: 'mb-0', text: 'Assignments are never shown on the organizer page; the organizer only sees that the draw happened. Exclusions are capped so they cannot narrow the draw down, and everyone can see how many pairs were set.' })))),
    panel(h('h2', null, icon('shield-check', 'me-2'), 'Privacy'),
      h('ul', null,
        h('li', null, h('strong', null, config.emailEnabled ? 'No accounts. ' : 'No accounts, no email. '), 'Links are the key: anyone holding a link can do what that link allows. Share join links freely; keep organizer and personal links private.'),
        config.emailEnabled ? h('li', null, h('strong', null, 'Email is optional. '), 'If you leave an address, we send you your link and tell you when names are drawn. Nothing else, no newsletters.') : null,
        h('li', null, h('strong', null, 'What we store: '), `group name, budget, dates, description, participant names, wishlists, exclusions, assignments${config.emailEnabled ? ', email addresses you chose to leave' : ''} and anonymous notes. Nothing else.`),
        h('li', null, h('strong', null, 'Where: '), 'in a Cloudflare database. The secret part of each link is stored scrambled, so even we cannot rebuild your links.'),
        h('li', null, h('strong', null, 'Your browser: '), 'remembers your groups and links on this device so "My groups" works. Nothing is sent anywhere else.'),
        h('li', null, h('strong', null, 'Deleting: '), 'the organizer can delete the whole group at any time; this removes all participants, assignments and notes.'),
        h('li', null, h('strong', null, 'Retention: '), 'groups are removed automatically about 90 days after their exchange date (or after they were created, if no date was set).'))),
    panel(h('h2', null, icon('code-slash', 'me-2'), 'Open source'),
      h('p', { class: 'mb-0' }, 'Plain JavaScript, Bootstrap 5 with the Bootswatch Sketchy theme, Cloudflare Workers and D1. ',
        REPO_URL ? h('a', { href: REPO_URL, target: '_blank', rel: 'noopener' }, 'Source code') : 'Source code is published in a public repository.')));
}

// ---------------------------------------------------------------------------
// View: Join page  /g/:id
// ---------------------------------------------------------------------------
async function joinView({ id }) {
  let data;
  try {
    data = await api.getGroup(id);
  } catch (err) {
    if (err.status === 404) return errorPanel('Group not found', 'This group does not exist or has been deleted by its organizer.');
    throw err;
  }
  const { group, participants } = data;
  setTitle(group.name);
  updateGroupName(group.id, group.name);

  const mine = findGroup(group.id, 'participant');
  const adminMine = findGroup(group.id, 'admin');

  const countPill = pill(`${participants.length} joined`, 'grey');
  const header = panel(
    h('div', { class: 'd-flex align-items-center flex-wrap gap-2 mb-2' }, statusPill(group.status), countPill),
    h('h1', { text: group.name }),
    groupMeta(group, [group.drawDate && group.status !== 'drawn' ? metaRow('shuffle', 'Names are drawn on', formatDate(group.drawDate), ' ') : null]),
    group.exclusionCount > 0 ? h('p', { class: 'small text-muted mt-2 mb-0' }, icon('people-fill', 'me-1'), `The organizer set ${group.exclusionCount} exclusion pair${group.exclusionCount === 1 ? '' : 's'} (people who must not draw each other).`) : null,
    adminMine ? h('p', { class: 'mt-3 mb-0' }, h('a', { class: 'btn btn-outline-success', href: withBase(`/g/${enc(group.id)}/admin/${enc(adminMine.token)}`) }, icon('sliders', 'me-1'), 'You organize this group - open organizer page')) : null,
  );

  const names = h('div');
  const renderNames = () => {
    clear(names);
    const me = findGroup(group.id, 'participant');
    appendChildren(names, participants.length
      ? participants.map((p) => h('span', { class: 'name-pill' + (me && me.participantName === p.name ? ' name-pill--me' : '') }, icon('person-fill'), h('span', { text: p.name })))
      : [h('p', { class: 'muted-note mb-0', text: 'Nobody has joined yet. Be the first!' })]);
    countPill.textContent = `${participants.length} joined`;
  };
  renderNames();
  const who = panel(h('h2', null, icon('people', 'me-2'), 'Who is in'), names);

  // Called by the join form after a successful join: keeps the list and count in sync.
  const onJoined = (participant) => {
    participants.push({ id: participant.id, name: participant.name });
    renderNames();
  };

  let action;
  if (mine) {
    const welcome = door('solved',
      pill('You joined', 'gold'),
      h('h3', { class: 'calendar-door__title', text: `Welcome back${mine.participantName ? ', ' + mine.participantName : ''}!` }),
      h('p', null, group.status === 'drawn' ? 'The draw is done - open your personal page to see who you are gifting.' : 'The draw has not happened yet. Open your personal page to edit your wishlist and check back later.'),
      h('a', { class: 'btn btn-success btn-lg w-100', href: withBase(`/g/${enc(group.id)}/p/${enc(mine.token)}`) }, icon('envelope-heart', 'me-1'), 'Open my page'));
    if (group.status !== 'drawn') {
      // Shared device: let another person join from the same browser.
      const other = h('button', { type: 'button', class: 'btn btn-link mt-2 px-0' }, icon('person-plus', 'me-1'), `Not ${mine.participantName || 'you'}? Join as someone else`);
      other.addEventListener('click', () => { welcome.replaceWith(joinForm(group, onJoined)); });
      welcome.append(h('div', null, other));
    }
    action = welcome;
  } else if (group.status === 'drawn') {
    action = door('locked',
      pill('Closed', 'grey'),
      h('h3', { class: 'calendar-door__title', text: 'Draw is done - joining is closed' }),
      h('p', { class: 'mb-0', text: 'If you already joined, open your personal link (it was shown when you joined and saved in that browser). Otherwise ask the organizer to reset the draw.' }));
  } else {
    action = joinForm(group, onJoined);
  }

  return h('div', null, header, h('div', { class: 'row g-3' }, h('div', { class: 'col-lg-7' }, action), h('div', { class: 'col-lg-5' }, who)));
}

function joinForm(group, onJoined) {
  const nameInput = h('input', { type: 'text', class: 'form-control', id: 'joinName', required: true, maxlength: NAME_MAX, autocomplete: 'name', placeholder: 'Your name as others know you' });
  const wish = textareaWithCounter({ id: 'joinWish', label: 'Wishlist (optional)', max: WISHLIST_MAX, rows: 4, placeholder: 'Ideas for your Secret Santa: sizes, favourite things, things to avoid…' });
  const email = emailOn(group) ? emailField({ id: 'joinEmail', label: 'Your email', required: true, hint: "We'll email you your link now and tell you who you got after the draw." }) : null;
  const submit = h('button', { type: 'submit', class: 'btn btn-primary btn-lg w-100' }, icon('person-plus', 'me-1'), 'Join');
  const form = h('form', { novalidate: true },
    h('div', { class: 'mb-3' }, h('label', { class: 'form-label fw-bold', for: 'joinName' }, 'Your name ', h('span', { class: 'text-danger', 'aria-hidden': 'true' }, '*')), nameInput),
    email ? email.el : null,
    h('details', { class: 'field-disclosure mb-3' },
      h('summary', null, icon('plus-circle', 'me-1'), 'Add a wishlist (optional)'),
      h('div', { class: 'mt-2' }, wish.el)),
    submit);
  const card = door('green', pill('Join'), h('h3', { class: 'calendar-door__title', text: 'Join this Secret Santa' }), form);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = nameInput.value.trim();
    if (!name) { nameInput.focus(); toast('Please enter your name.', 'error'); return; }
    if (email && !email.value()) { email.input.focus(); toast('Please add your email so we can tell you who you got.', 'error'); return; }
    setBusy(submit, true, 'Joining…');
    try {
      const body = { name, wishlist: wish.textarea.value.trim() || undefined };
      if (email && email.value()) body.email = email.value();
      const data = await api.join(group.id, body);
      rememberGroup({ groupId: group.id, name: group.name, role: 'participant', token: data.token, participantName: data.participant.name });
      toast(`Welcome, ${data.participant.name}!`);
      card.replaceWith(joinedSection(group, data.participant, data.token, { emailed: Boolean(body.email) }));
      if (onJoined) onJoined(data.participant);
    } catch (err) {
      toast(err.message, 'error');
      setBusy(submit, false);
      if (err.status === 409) nameInput.focus();
    }
  });
  return card;
}

function joinedSection(group, participant, token, { emailed = false } = {}) {
  const path = `/g/${enc(group.id)}/p/${enc(token)}`;
  const url = absoluteUrl(path);
  const save = h('button', { type: 'button', class: 'btn btn-primary btn-lg w-100 mb-2' }, icon(navigator.share ? 'share' : 'clipboard', 'me-1'), 'Save my link');
  save.addEventListener('click', () => shareLink(url, { title: `My Secret Santa link - ${group.name}`, text: 'My personal Secret Santa link (keep it private)', copiedMessage: 'Personal link copied - paste it somewhere safe' }));
  return door('solved',
    pill('Joined', 'gold'),
    h('h3', { class: 'calendar-door__title', text: `You're in, ${participant.name}!` }),
    group.drawDate ? h('p', { class: 'mb-2' }, icon('shuffle', 'me-1'), `Names are drawn on ${formatDate(group.drawDate)}.`) : null,
    save,
    linkText(url, 'Your personal link'),
    h('p', { class: 'hint-line mb-3' }, icon('exclamation-triangle-fill', 'me-1'), emailed ? 'Keep this link, it is the way back in. We also emailed it to you.' : 'Keep this link, it is the only way back in.'),
    h('a', { class: 'btn btn-outline-success w-100', href: withBase(path) }, icon('envelope-heart', 'me-1'), 'Open my page'));
}

// ---------------------------------------------------------------------------
// View: Participant page  /g/:id/p/:token
// ---------------------------------------------------------------------------
async function participantView({ id, token }) {
  let data;
  try {
    data = await api.getMe(id, token);
  } catch (err) {
    // A dead link must not linger in "My groups" or keep the join page in "Welcome back" mode.
    if (err.status === 401 || err.status === 403) {
      forgetGroup(id, 'participant', token);
      return errorPanel('This personal link is not valid', 'The link may be incomplete or the organizer removed you from the group. Check the link you saved or ask the organizer.');
    }
    if (err.status === 404) {
      forgetGroup(id, 'participant');
      forgetGroup(id, 'admin');
      return errorPanel('Group not found', 'This group does not exist or has been deleted by its organizer.');
    }
    throw err;
  }
  const { group, me, giftee, sentGift, receivedGift } = data;
  setTitle(`${me.name} · ${group.name}`);
  rememberGroup({ groupId: group.id, name: group.name, role: 'participant', token, participantName: me.name });

  const header = panel(
    h('div', { class: 'd-flex align-items-center flex-wrap gap-2 mb-2' }, statusPill(group.status), pill(`Hi ${me.name}`, 'grey')),
    h('h1', { text: group.name }),
    groupMeta(group),
    group.exclusionCount > 0 ? h('p', { class: 'small text-muted mt-2 mb-0' }, icon('people-fill', 'me-1'), `The organizer set ${group.exclusionCount} exclusion pair${group.exclusionCount === 1 ? '' : 's'} (people who must not draw each other).`) : null);

  // Gift sending & anonymous notes name the giftee, so they only appear once the
  // assignment envelope has been opened (never spoiling who you drew).
  const giftState = { sentGift: sentGift || null, lastGiftToken: null, emailStatus: null };
  let giftSection = null;
  let notes = null;
  const showAfterReveal = () => {
    if (group.status !== 'drawn' || !giftee) return;
    if (!giftSection) {
      giftSection = sendGiftSection(group, token, giftee, giftState);
      left.append(giftSection);
    }
    if (!notes) {
      notes = notesSection(group, token, giftee);
      left.append(notes);
    }
  };
  const hideAfterReveal = () => {
    if (giftSection) {
      giftSection.remove();
      giftSection = null;
    }
    if (notes) {
      notes.remove();
      notes = null;
      runNotesCleanups();
    }
  };
  const key = openedKey(group.id, me.id, group.drawnAt);
  const incoming = group.status === 'drawn' && receivedGift ? receivedGiftCard(group, token, receivedGift) : null;
  const left = h('div', { class: 'col-lg-7' },
    incoming,
    revealCard(group, giftee, { onOpen: showAfterReveal, onClose: hideAfterReveal, key, me }));
  const right = h('div', { class: 'col-lg-5' }, wishlistEditor(group, me, token), personalLinkCard(group, token));

  if (group.status === 'drawn' && giftee && wasOpened(key)) showAfterReveal();

  return h('div', null, header, h('div', { class: 'row g-3' }, left, right));
}

// Notes polling registers cleanups; when the notes panel is hidden mid-view
// we run (and drop) only those, leaving other view cleanups in place.
let notesCleanups = [];
function onNotesCleanup(fn) {
  notesCleanups.push(fn);
  onCleanup(fn);
}
function runNotesCleanups() {
  const fns = notesCleanups;
  notesCleanups = [];
  for (const fn of fns) { try { fn(); } catch { /* ignore */ } }
}

function revealCard(group, giftee, { onOpen, onClose, key, me } = {}) {
  if (group.status !== 'drawn' || !giftee) {
    const byEmail = me && me.email && emailOn(group) ? " We'll also email you when it happens." : '';
    return door('locked',
      pill('Waiting', 'grey'),
      h('h3', { class: 'calendar-door__title' }, icon('hourglass-split', 'me-2'),
        group.drawDate ? `You're in! Names are drawn on ${formatDate(group.drawDate)}.` : "You're in! Waiting for the organizer to draw names."),
      h('p', { class: 'mb-0', text: `${group.drawDate ? 'Come back to this page on that day' : 'Come back to this page later'} - your envelope will be waiting here.${byEmail} Meanwhile you can fill in your wishlist below.` }));
  }

  // Heading and intro live in .reveal-head so they can fade out while the letter slides up.
  const head = h('div', { class: 'reveal-head' }, pill('Drawn', 'gold'), h('h3', { class: 'calendar-door__title', text: 'Your Secret Santa assignment' }));
  const card = door('green reveal', head);
  const showResult = (animate) => {
    const hideBtn = h('button', { type: 'button', class: 'btn btn-link btn-sm text-muted mt-2' }, icon('envelope', 'me-1'), 'Hide');
    hideBtn.addEventListener('click', () => {
      markOpened(key, false);
      card.replaceWith(revealCard(group, giftee, { onOpen, onClose, key }));
      if (onClose) onClose();
    });
    return h('div', { class: animate ? 'reveal-result' : '' },
      h('p', { class: 'mb-1 mt-2', text: 'You are gifting' }),
      h('div', { class: 'giftee-name mb-3' }, icon('gift-fill', 'me-2'), h('span', { text: giftee.name })),
      h('h4', { class: 'h6 text-start', text: `${giftee.name}'s wishlist` }),
      h('div', { class: 'text-start' }, wishlistBlock(giftee.wishlist, `${giftee.name} has not written a wishlist yet. You can ask them anonymously below!`)),
      h('p', { class: 'small text-muted mt-3 mb-0', text: 'Keep it secret! Nobody else - not even the organizer - can see this.' }),
      hideBtn);
  };

  if (wasOpened(key)) {
    card.append(showResult(false));
    return card;
  }

  // The envelope IS the button; its hint text is the visible label. The letter
  // inside (with the name) is hidden from assistive tech until it is opened.
  const envelope = h('button', { type: 'button', class: 'envelope', 'aria-label': 'Open your envelope' },
    h('span', { class: 'envelope__back' }),
    h('span', { class: 'envelope__letter', 'aria-hidden': 'true' }, h('span', { class: 'small text-muted', text: 'You are gifting…' }), h('span', { class: 'envelope__letter-name', text: giftee.name })),
    h('span', { class: 'envelope__front' }),
    h('span', { class: 'envelope__flap' }),
    h('span', { class: 'envelope__seal' }, icon('gift-fill')),
    h('span', { class: 'envelope__hint', text: 'Open your envelope' }));
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let opened = false;
  envelope.addEventListener('click', () => {
    if (opened) return;
    opened = true;
    card.classList.add('is-opening');
    envelope.classList.add('is-open');
    envelope.setAttribute('aria-label', `You are gifting ${giftee.name}`);
    markOpened(key, true);
    setTimeout(() => {
      intro.remove();
      card.classList.remove('is-opening');
      envelope.replaceWith(showResult(true));
      if (onOpen) onOpen();
    }, reduce ? 50 : 1700);
  });
  const intro = h('p', { class: 'mb-1', text: 'Names have been drawn. Tap the envelope to see who you are gifting.' });
  head.append(intro);
  card.append(envelope);
  return card;
}

function wishlistEditor(group, me, token) {
  const wish = textareaWithCounter({ id: 'myWish', label: 'My wishlist', value: me.wishlist || '', max: WISHLIST_MAX, rows: 5, placeholder: 'Help your Secret Santa: ideas, sizes, things you already have…' });
  // Email (when the server can send mail) is saved together with the wishlist.
  const email = emailOn(group) ? emailField({
    id: 'myEmail',
    label: 'My email',
    required: true,
    value: me.email || '',
    hint: group.status === 'drawn' ? "We'll email you here when your Secret Santa sends your gift." : (me.email ? "We'll email you your envelope link when names are drawn. Only you can see this." : 'Add your email so we can send you your envelope link when names are drawn.'),
  }) : null;
  const save = h('button', { type: 'submit', class: 'btn btn-success w-100' }, icon('save', 'me-1'), email ? 'Save' : 'Save wishlist');
  const form = h('form', { novalidate: true }, wish.el, email ? email.el : null, save);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    setBusy(save, true, 'Saving…');
    try {
      const body = { wishlist: wish.textarea.value.trim() };
      if (email && (email.value() || me.email)) body.email = email.value() || null;
      const data = await api.patchMe(group.id, token, body);
      if (data && data.me) {
        wish.textarea.value = data.me.wishlist || '';
        if (email && 'email' in data.me) email.input.value = data.me.email || '';
      }
      wish.count.textContent = `${wish.textarea.value.length} / ${WISHLIST_MAX}`;
      toast(email ? 'Saved' : 'Wishlist saved');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy(save, false);
    }
  });
  return door('', pill('You', 'red'), h('h3', { class: 'calendar-door__title', text: me.name }),
    h('p', { class: 'small text-muted', text: group.status === 'drawn' ? 'Your Secret Santa can see this.' : 'Only your Secret Santa will see this after the draw.' }), form);
}

function personalLinkCard(group, token) {
  const url = absoluteUrl(`/g/${enc(group.id)}/p/${enc(token)}`);
  const save = h('button', { type: 'button', class: 'btn btn-outline-success w-100 mb-2' }, icon(navigator.share ? 'share' : 'clipboard', 'me-1'), 'Save my link');
  save.addEventListener('click', () => shareLink(url, { title: `My Secret Santa link - ${group.name}`, text: 'My personal Secret Santa link (keep it private)', copiedMessage: 'Personal link copied - paste it somewhere safe' }));
  return door('blue', pill('Your link', 'grey'), h('h3', { class: 'calendar-door__title', text: 'Your personal link' }),
    h('p', { class: 'small', text: 'Keep it, it is the only way back in.' }),
    save,
    linkText(url, 'Your personal link'),
    h('div', { class: 'mt-2' }, h('a', { class: 'btn btn-link px-0', href: withBase(`/g/${enc(group.id)}`) }, icon('people', 'me-1'), 'See who else is in the group')));
}

// ---- Gifts (Send & Receive on Participant Page) -----------------------------

function wrapLabel(styleId) {
  const found = WRAP_OPTIONS.find((w) => w.id === styleId);
  return found ? found.label : 'Crimson & Gold';
}

function miniGiftSwatch(styleId) {
  return h('span', { class: `gift-mini-box gift-mini-box--${styleId || 'crimson'}`, 'aria-hidden': 'true' },
    h('span', { class: 'gift-mini-box__ribbon-v' }),
    h('span', { class: 'gift-mini-box__ribbon-h' }),
    h('span', { class: 'gift-mini-box__bow' }));
}

function receivedGiftCard(group, token, receivedGift) {
  const giftPath = `/g/${enc(group.id)}/gift/${enc(token)}`;
  const opened = Boolean(receivedGift.openedAt);
  return door('gold gift-incoming-card',
    h('div', { class: 'd-flex align-items-center justify-content-between flex-wrap gap-2 mb-2' },
      pill(opened ? 'Gift unwrapped' : 'Gift for you', 'gold'),
      h('span', { class: 'small text-muted', text: opened ? `Opened ${formatDateTime(receivedGift.openedAt)}` : 'Waiting for you!' })),
    h('div', { class: 'd-flex align-items-center gap-3 mb-3' },
      miniGiftSwatch(receivedGift.wrapStyle),
      h('div', { class: 'min-w-0' },
        h('h3', { class: 'calendar-door__title mt-0 mb-1', text: opened ? 'Your Secret Santa gift' : 'Your Secret Santa sent you a gift!' }),
        h('p', { class: 'mb-0 small', text: opened
          ? 'Open it again anytime to re-read the card or replay the 3D unwrapping.'
          : 'A wrapped 3D gift box is waiting for you. Untie the ribbon to see what is inside!' }))),
    h('a', { class: 'btn btn-primary btn-lg w-100', href: withBase(giftPath) },
      icon('gift-fill', 'me-2'),
      opened ? 'Open your gift again' : 'Unwrap your gift in 3D'));
}

function wrapStylePicker(selectedValue, nameAttr = 'wrapStyle') {
  let current = WRAP_OPTIONS.some((o) => o.id === selectedValue) ? selectedValue : 'crimson';
  const groupEl = h('div', { class: 'wrap-picker', role: 'radiogroup', 'aria-label': 'Wrapping paper style' });
  const inputs = [];
  for (const opt of WRAP_OPTIONS) {
    const id = `${nameAttr}_${opt.id}`;
    const radio = h('input', {
      type: 'radio',
      class: 'wrap-option__input',
      name: nameAttr,
      id,
      value: opt.id,
      checked: opt.id === current || null,
    });
    radio.addEventListener('change', () => {
      if (radio.checked) current = opt.id;
    });
    inputs.push(radio);
    groupEl.append(
      h('label', { class: 'wrap-option', for: id },
        radio,
        h('span', { class: 'wrap-option__card' },
          miniGiftSwatch(opt.id),
          h('span', { class: 'wrap-option__label', text: opt.label }))));
  }
  return {
    el: h('div', { class: 'mb-3' },
      h('div', { class: 'form-label fw-bold mb-2', text: 'Wrapping paper' }),
      groupEl),
    value: () => current,
  };
}

function sendGiftSection(group, token, giftee, state) {
  const host = panel();
  let editing = false;

  function emailHintForSend() {
    if (!emailOn(group)) return `Wrap a festive 3D gift box for ${giftee.name} and get a private link to share.`;
    if (giftee.hasEmail) return `Wrap a festive 3D gift box for ${giftee.name}. We'll send them an email with a link to unwrap it on the web.`;
    return `${giftee.name} hasn't added an email address yet. You can still wrap a gift now and share the unwrap link directly.`;
  }

  function renderForm({ isEdit }) {
    const existing = state.sentGift;
    const picker = wrapStylePicker(existing ? existing.wrapStyle : 'crimson', isEdit ? 'editWrap' : 'newWrap');
    const titleInput = h('input', {
      type: 'text',
      class: 'form-control',
      id: isEdit ? 'editGiftTitle' : 'giftTitle',
      maxlength: GIFT_TITLE_MAX,
      placeholder: `A holiday surprise for ${giftee.name}!`,
    });
    titleInput.value = existing && existing.title ? existing.title : '';

    const msg = textareaWithCounter({
      id: isEdit ? 'editGiftMsg' : 'giftMsg',
      label: config.filesEnabled ? 'Card message / gift note (optional if PDF attached)' : 'Card message / gift note',
      value: existing ? existing.message : '',
      max: GIFT_MESSAGE_MAX,
      rows: 4,
      placeholder: `Write a festive card for ${giftee.name}, or include a voucher code / clue…`,
      required: !config.filesEnabled,
    });

    const filePicker = filePickerField({
      id: isEdit ? 'editGiftFile' : 'giftFile',
      existingFile: existing ? existing.file : null,
      label: 'Attach PDF voucher or image (optional)',
    });

    const urlInput = h('input', {
      type: 'url',
      class: 'form-control',
      id: isEdit ? 'editGiftUrl' : 'giftUrl',
      maxlength: GIFT_URL_MAX,
      inputmode: 'url',
      autocapitalize: 'off',
      spellcheck: 'false',
      placeholder: 'https://… (optional e-gift link, playlist, photo album)',
    });
    urlInput.value = existing && existing.giftUrl ? existing.giftUrl : '';

    const submit = h('button', { type: 'submit', class: 'btn btn-primary btn-lg w-100' },
      icon('gift-fill', 'me-2'),
      isEdit ? 'Save gift changes' : `Wrap & send gift to ${giftee.name}`);

    const cancelBtn = isEdit ? h('button', { type: 'button', class: 'btn btn-outline-secondary w-100 mt-2' }, 'Cancel') : null;
    if (cancelBtn) cancelBtn.addEventListener('click', () => { editing = false; draw(); });

    const form = h('form', { novalidate: true },
      picker.el,
      h('div', { class: 'mb-3' },
        h('label', { class: 'form-label fw-bold', for: titleInput.id, text: 'Gift tag headline (optional)' }),
        titleInput),
      msg.el,
      filePicker.el,
      h('div', { class: 'mb-3' },
        h('label', { class: 'form-label fw-bold', for: urlInput.id, text: 'Gift link (optional)' }),
        urlInput,
        h('div', { class: 'form-text', text: 'Must start with https:// or http://' })),
      submit,
      cancelBtn);

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const message = msg.textarea.value.trim();
      const fState = filePicker.getState();
      if (!message && !fState.hasFile) {
        msg.textarea.focus();
        toast('Please write a gift message or attach a PDF / image.', 'error');
        return;
      }
      const payload = {
        wrapStyle: picker.value(),
        title: titleInput.value.trim() || null,
        message,
        giftUrl: urlInput.value.trim() || null,
        removeFile: fState.removeFile || undefined,
      };
      setBusy(submit, true, isEdit ? 'Saving…' : (fState.file ? 'Uploading & wrapping…' : 'Wrapping & sending…'));
      try {
        if (isEdit) {
          const res = await api.patchGift(group.id, token, payload, fState.file);
          state.sentGift = res.gift;
          editing = false;
          toast('Gift updated! Existing links stay valid.');
        } else {
          const res = await api.sendGift(group.id, token, payload, fState.file);
          state.sentGift = res.gift;
          state.lastGiftToken = res.giftToken || null;
          state.emailStatus = res.emailStatus || null;
          if (res.emailSent) toast(`Gift wrapped & emailed to ${giftee.name}!`);
          else toast('Gift wrapped! Share the unwrap link below.');
        }
        draw();
      } catch (err) {
        toast(err.message, 'error');
        setBusy(submit, false);
      }
    });

    return door('',
      pill(isEdit ? 'Edit gift' : 'Send a gift', 'red'),
      h('h3', { class: 'calendar-door__title', text: isEdit ? `Edit gift for ${giftee.name}` : `Wrap a gift for ${giftee.name}` }),
      h('p', { class: 'small text-muted', text: isEdit ? 'Updates appear right away — any link already sent keeps working.' : emailHintForSend() }),
      form);
  }

  function renderSentCard() {
    const g = state.sentGift;
    const previewPath = `/g/${enc(group.id)}/gift/${enc(token)}?preview=1`;

    // Status message for email delivery
    let emailNotice = null;
    if (state.emailStatus === 'failed') {
      emailNotice = h('p', { class: 'warning-box small mb-3' },
        icon('exclamation-triangle-fill', 'me-1'),
        `Your gift is wrapped, but we couldn't deliver the email to ${giftee.name} right now. Share the unwrap link below or try resending.`);
    } else if (g.emailedAt) {
      emailNotice = h('p', { class: 'small text-success fw-bold mb-2' },
        icon('envelope-check-fill', 'me-1'),
        `Email sent to ${giftee.name} (${formatDateTime(g.emailedAt)}).`);
    } else if (emailOn(group) && !giftee.hasEmail) {
      emailNotice = h('p', { class: 'small text-muted mb-2' },
        icon('envelope-slash', 'me-1'),
        `${giftee.name} hasn't added an email address yet. Share the unwrap link with them directly, or resend once they add one.`);
    } else if (emailOn(group) && giftee.hasEmail) {
      emailNotice = h('p', { class: 'small text-muted mb-2' },
        icon('envelope', 'me-1'),
        `Email not sent yet — press "Send email" below to email ${giftee.name}.`);
    } else {
      emailNotice = h('p', { class: 'small text-muted mb-2' },
        icon('link-45deg', 'me-1'),
        `Share the private unwrap link with ${giftee.name} so they can open their 3D gift.`);
    }

    // Shareable link box (shown right after sending or resending, when we hold the fresh plaintext token)
    let linkBlock = null;
    if (state.lastGiftToken) {
      const giftUrl = absoluteUrl(`/g/${enc(group.id)}/gift/${enc(state.lastGiftToken)}`);
      const shareBtn = h('button', { type: 'button', class: 'btn btn-outline-success w-100 mb-2' },
        icon(navigator.share ? 'share' : 'clipboard', 'me-1'),
        'Share / copy unwrap link');
      shareBtn.addEventListener('click', () => shareLink(giftUrl, {
        title: `A Secret Santa gift for ${giftee.name}`,
        text: `Your Secret Santa wrapped a gift for you! Unwrap it here:`,
        copiedMessage: 'Gift unwrap link copied!',
      }));
      linkBlock = h('div', { class: 'mb-3' },
        h('p', { class: 'hint-line mb-1', text: `Private unwrap link for ${giftee.name}:` }),
        shareBtn,
        linkText(giftUrl, 'Gift unwrap link'));
    }

    const editBtn = h('button', { type: 'button', class: 'btn btn-outline-success' }, icon('pencil', 'me-1'), 'Edit gift');
    editBtn.addEventListener('click', () => { editing = true; draw(); });

    const resendLabel = emailOn(group) && giftee.hasEmail
      ? (g.emailedAt ? 'Resend email & link' : `Email gift to ${giftee.name}`)
      : 'Get fresh unwrap link';
    const resendBtn = h('button', { type: 'button', class: 'btn btn-outline-secondary' },
      icon(emailOn(group) && giftee.hasEmail ? 'envelope-paper' : 'link-45deg', 'me-1'),
      resendLabel);
    resendBtn.addEventListener('click', async () => {
      if (g.emailedAt && emailOn(group) && giftee.hasEmail) {
        const ok = await inlineConfirm(resendBtn, {
          question: `Send another gift email to ${giftee.name}?`,
          detail: 'Their previous unwrap link will still work too.',
          confirmText: 'Yes, resend',
        });
        if (!ok) return;
      }
      setBusy(resendBtn, true, 'Sending…');
      try {
        const res = await api.resendGift(group.id, token);
        state.sentGift = res.gift;
        state.lastGiftToken = res.giftToken || null;
        state.emailStatus = res.emailStatus || null;
        if (res.emailSent) toast(`Gift email sent to ${giftee.name}!`);
        else toast('Fresh unwrap link ready below.');
        draw();
      } catch (err) {
        toast(err.message, 'error');
        setBusy(resendBtn, false);
      }
    });

    return door('solved',
      h('div', { class: 'd-flex align-items-center justify-content-between flex-wrap gap-2 mb-2' },
        pill('Gift sent', 'gold'),
        pill(g.openedAt ? `Unwrapped ${formatDateTime(g.openedAt)}` : 'Waiting to be unwrapped', g.openedAt ? '' : 'grey')),
      h('div', { class: 'd-flex align-items-center gap-3 mb-2' },
        miniGiftSwatch(g.wrapStyle),
        h('div', { class: 'min-w-0' },
          h('h3', { class: 'calendar-door__title mt-0 mb-0', text: g.title || `Wrapped gift for ${giftee.name}` }),
          h('p', { class: 'small text-muted mb-0', text: `${wrapLabel(g.wrapStyle)} · Wrapped ${formatDateTime(g.createdAt)}` }))),
      emailNotice,
      h('div', { class: 'gift-summary-box mb-3' },
        g.message ? h('pre', { class: 'wishlist-text border-0 p-0 bg-transparent', text: g.message }) : null,
        g.file ? h('p', { class: 'small mt-2 mb-0 fw-bold text-danger' },
          icon(g.file.type === 'application/pdf' ? 'file-earmark-pdf-fill' : 'file-earmark-image-fill', 'me-1'),
          `${g.file.name} (${formatFileSize(g.file.size)})`) : null,
        g.giftUrl ? h('p', { class: 'small mt-2 mb-0 text-truncate' },
          icon('box-arrow-up-right', 'me-1'),
          h('a', { href: g.giftUrl, target: '_blank', rel: 'noopener noreferrer', text: g.giftUrl })) : null),
      linkBlock,
      h('div', { class: 'd-flex flex-wrap gap-2' },
        h('a', { class: 'btn btn-gold flex-grow-1', href: withBase(previewPath) }, icon('stars', 'me-1'), 'Preview 3D unwrapping'),
        editBtn,
        resendBtn));
  }

  function draw() {
    clear(host);
    host.append(
      h('h2', null, icon('gift', 'me-2'), 'Send a gift'),
      state.sentGift && !editing ? renderSentCard() : renderForm({ isEdit: Boolean(state.sentGift && editing) }),
    );
  }

  draw();
  return host;
}

// ---------------------------------------------------------------------------
// View: 3D Festive Gift Opening Page  /g/:id/gift/:token
// ---------------------------------------------------------------------------
async function giftView({ id, token }) {
  const params = new URLSearchParams(location.search);
  const preview = params.get('preview') === '1';

  let data;
  try {
    data = await api.getGift(id, token, { preview });
  } catch (err) {
    if (err.status === 401 || err.status === 403) {
      return errorPanel('This gift link is not valid', 'The link may be incomplete or no longer valid. Check the email or message you received.');
    }
    if (err.status === 404) {
      return errorPanel('No gift found here yet', err.message || 'This gift does not exist or has been removed.');
    }
    throw err;
  }

  const { group, gift, viewerRole } = data;
  const isPreview = Boolean(data.preview);
  setTitle(`A gift for ${gift.recipientName} · ${group.name}`);
  document.body.classList.add('is-gift-page');

  let controller = null;
  let muted = false;
  let openedSent = false;
  let openedAt = gift.openedAt || null;

  // Top floating holiday bar (sits gracefully beneath the Christmas garland)
  const backHref = (viewerRole === 'participant' || isPreview)
    ? withBase(`/g/${enc(group.id)}/p/${enc(token)}`)
    : withBase('/');
  const backLabel = (viewerRole === 'participant' || isPreview) ? 'Back to my page' : 'Secret Santa';
  const backIcon = (viewerRole === 'participant' || isPreview) ? 'arrow-left' : 'gift-fill';

  const soundIcon = icon('volume-up-fill');
  const soundBtn = h('button', {
    type: 'button',
    class: 'btn btn-sm gift-topbar__btn',
    'aria-pressed': 'false',
    title: 'Toggle festive sound effects',
  }, soundIcon, h('span', { class: 'd-none d-sm-inline ms-1', text: 'Sound' }));

  const topReplayBtn = h('button', {
    type: 'button',
    class: 'btn btn-sm gift-topbar__btn d-none',
    title: 'Replay 3D unwrapping',
  }, icon('arrow-counterclockwise'), h('span', { class: 'd-none d-sm-inline ms-1', text: 'Replay' }));

  const topbar = h('div', { class: 'gift-topbar' },
    h('a', { class: 'btn btn-sm gift-topbar__btn gift-topbar__brand', href: backHref }, icon(backIcon, 'me-1'), backLabel),
    h('div', { class: 'gift-topbar__meta' },
      h('span', { class: 'gift-topbar__group', text: group.name }),
      isPreview ? pill('Preview', 'gold') : null),
    h('div', { class: 'd-flex align-items-center gap-2' }, topReplayBtn, soundBtn));

  // Hero header above the 3D box
  const subtitleEl = h('p', { class: 'gift-hero__sub', text: 'Drag to spin the box · Tap the bow to untie the ribbon' });
  const hero = h('div', { class: 'gift-hero' },
    h('div', { class: 'gift-hero__eyebrow' },
      icon('stars', 'me-1'),
      isPreview ? `Preview for ${gift.recipientName}` : 'A gift from your Secret Santa'),
    h('h1', { class: 'gift-hero__title', text: `For ${gift.recipientName}!` }),
    subtitleEl);

  // Center 3D WebGL stage
  const canvasHost = h('div', { class: 'gift-stage-canvas-host' },
    h('div', { class: 'gift-stage-loading' },
      h('div', { class: 'spinner-border text-light', 'aria-hidden': 'true' }),
      h('div', { class: 'mt-2 small', text: 'Preparing your 3D gift…' })));

  const dragHint = h('div', { class: 'gift-stage-hint', 'aria-hidden': 'true' },
    icon('arrows-move', 'me-1'),
    'Drag to spin · Tap to unwrap');

  const stageWrap = h('div', { class: `gift-stage-wrap gift-stage-wrap--${gift.wrapStyle || 'crimson'}` },
    canvasHost,
    dragHint);

  // Step progress indicators
  const step1 = h('span', { class: 'gift-step gift-step--active' }, icon('1-circle-fill', 'me-1'), 'Untie ribbon');
  const step2 = h('span', { class: 'gift-step' }, icon('2-circle-fill', 'me-1'), 'Open lid');
  const step3 = h('span', { class: 'gift-step' }, icon('3-circle-fill', 'me-1'), 'Your gift');
  const stepsBar = h('div', { class: 'gift-steps', 'aria-hidden': 'true' }, step1, step2, step3);

  // Primary tactile unboxing CTA button
  const actionBtn = h('button', { type: 'button', class: 'btn btn-gift-action' },
    icon('gift-fill', 'me-2'),
    'Pull the ribbon');

  const skipBtn = (!isPreview && openedAt)
    ? h('button', { type: 'button', class: 'btn btn-link gift-skip-btn' }, 'Already unwrapped · Skip to card')
    : null;

  const controls = h('div', { class: 'gift-controls' }, stepsBar, actionBtn, skipBtn);

  // Festive revealed greeting card (appears gracefully once the 3D box bursts open!)
  let safeHost = '';
  if (gift.giftUrl) {
    try { safeHost = new URL(gift.giftUrl).hostname; } catch { safeHost = ''; }
  }

  const cardReplayBtn = h('button', { type: 'button', class: 'btn btn-outline-success' },
    icon('arrow-counterclockwise', 'me-1'),
    'Replay 3D unwrapping');

  const openedMeta = h('p', {
    class: 'small text-muted mb-0 mt-3 text-center',
    text: openedAt ? `Unwrapped ${formatDateTime(openedAt)}` : '',
  });

  const giftFileUrl = gift.file
    ? absoluteUrl(`/api/groups/${enc(group.id)}/gift/file?t=${enc(token)}${isPreview ? '&preview=1' : ''}`)
    : null;

  const revealCardEl = h('section', { class: 'gift-reveal-wrap d-none', 'aria-live': 'polite' },
    h('div', { class: 'gift-reveal-card' },
      h('div', { class: 'gift-wax-seal', 'aria-hidden': 'true' }, icon('gift-fill')),
      h('div', { class: 'text-center mb-3' },
        pill('From your Secret Santa', 'gold'),
        h('h2', { class: 'gift-reveal-card__title', text: gift.title || `Happy Holidays, ${gift.recipientName}!` })),
      gift.message ? h('div', { class: 'gift-card-message-wrap' },
        h('div', { class: 'gift-card-message', text: gift.message })) : null,
      giftFileRevealBlock({ file: gift.file, fileUrl: giftFileUrl, showQr: true }),
      gift.giftUrl ? h('div', { class: 'gift-card-link-box mt-3 text-center' },
        h('a', {
          class: 'btn btn-success btn-lg w-100',
          href: gift.giftUrl,
          target: '_blank',
          rel: 'noopener noreferrer',
        }, icon('box-arrow-up-right', 'me-2'), 'Open your gift link'),
        safeHost ? h('p', { class: 'small text-muted mt-1 mb-2', text: `Opens ${safeHost} in a new tab` }) : null,
        !gift.file ? qrCodeSlot(gift.giftUrl, { caption: 'Or scan with your phone', size: 156, compact: true }) : null) : null,
      h('div', { class: 'd-flex flex-wrap justify-content-center gap-2 mt-4' },
        cardReplayBtn,
        viewerRole === 'participant'
          ? h('a', { class: 'btn btn-primary', href: backHref }, icon('chat-heart', 'me-1'), 'Thank your Secret Santa')
          : (isPreview
            ? h('a', { class: 'btn btn-primary', href: backHref }, icon('arrow-left', 'me-1'), 'Back to my page')
            : h('a', { class: 'btn btn-outline-secondary', href: withBase('/') }, icon('house', 'me-1'), 'Secret Santa home'))),
      openedMeta));

  const root = h('div', { class: 'gift-experience' }, topbar, hero, stageWrap, controls, revealCardEl);

  // Sync UI state with 3D choreography stages
  function syncStage(stage) {
    step1.className = 'gift-step' + (stage === 'wrapped' || stage === 'untying' ? ' gift-step--active' : ' gift-step--done');
    step2.className = 'gift-step' + (stage === 'untied' || stage === 'opening' ? ' gift-step--active' : (stage === 'opened' ? ' gift-step--done' : ''));
    step3.className = 'gift-step' + (stage === 'opened' ? ' gift-step--active gift-step--done' : '');

    topReplayBtn.classList.toggle('d-none', stage === 'wrapped');
    if (skipBtn) skipBtn.classList.toggle('d-none', stage !== 'wrapped');
    dragHint.classList.toggle('is-faded', stage === 'opening' || stage === 'opened');

    if (stage === 'wrapped') {
      subtitleEl.textContent = 'Drag to spin the box · Tap the bow to untie the ribbon';
      controls.classList.remove('d-none');
      actionBtn.disabled = false;
      actionBtn.className = 'btn btn-gift-action';
      actionBtn.replaceChildren(icon('gift-fill', 'me-2'), 'Pull the ribbon');
      revealCardEl.classList.add('d-none');
      revealCardEl.classList.remove('is-visible');
      stageWrap.classList.remove('is-opened');
    } else if (stage === 'untying') {
      subtitleEl.textContent = 'Untying the satin bow…';
      actionBtn.disabled = true;
      actionBtn.className = 'btn btn-gift-action';
      actionBtn.replaceChildren(h('span', { class: 'spinner-border spinner-border-sm me-2', 'aria-hidden': 'true' }), 'Untying ribbon…');
    } else if (stage === 'untied') {
      subtitleEl.textContent = 'Warm light is glowing inside! Tap the box to open it';
      actionBtn.disabled = false;
      actionBtn.className = 'btn btn-gift-action btn-gift-action--gold';
      actionBtn.replaceChildren(icon('stars', 'me-2'), 'Open the gift box!');
    } else if (stage === 'opening') {
      subtitleEl.textContent = 'Unwrapping your surprise…';
      actionBtn.disabled = true;
      actionBtn.className = 'btn btn-gift-action btn-gift-action--gold';
      actionBtn.replaceChildren(h('span', { class: 'spinner-border spinner-border-sm me-2', 'aria-hidden': 'true' }), 'Unwrapping…');
    } else if (stage === 'opened') {
      subtitleEl.textContent = `Happy Holidays, ${gift.recipientName}!`;
      controls.classList.add('d-none');
      stageWrap.classList.add('is-opened');
      revealCardEl.classList.remove('d-none');
      requestAnimationFrame(() => revealCardEl.classList.add('is-visible'));

      // Record first unwrap on server (skipped in Santa preview mode)
      if (!isPreview && !openedSent) {
        openedSent = true;
        api.openGift(group.id, token).then((res) => {
          if (res && res.openedAt) {
            openedAt = res.openedAt;
            openedMeta.textContent = `Unwrapped ${formatDateTime(openedAt)}`;
          }
        }).catch(() => { /* non-blocking */ });
      }
    }
  }

  actionBtn.addEventListener('click', () => { if (controller) controller.advance(); });
  if (skipBtn) {
    skipBtn.addEventListener('click', () => { if (controller) controller.skipToOpened(); });
  }
  const doReplay = () => {
    if (!controller) return;
    controller.replay();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  topReplayBtn.addEventListener('click', doReplay);
  cardReplayBtn.addEventListener('click', doReplay);

  soundBtn.addEventListener('click', () => {
    muted = !muted;
    if (controller) controller.setMuted(muted);
    soundBtn.setAttribute('aria-pressed', String(muted));
    soundIcon.className = `bi bi-${muted ? 'volume-mute-fill' : 'volume-up-fill'}`;
  });

  // Lazily load the 3D engine after the container enters the DOM
  let cancelled = false;
  onCleanup(() => {
    cancelled = true;
    if (controller) controller.destroy();
    controller = null;
    document.body.classList.remove('is-gift-page');
  });

  const engineUrl = new URL('gift3d.js', document.baseURI).href;
  import(engineUrl).then(async (mod) => {
    if (cancelled) return;
    // Wait one frame so canvasHost has final layout dimensions
    await new Promise((r) => requestAnimationFrame(r));
    if (cancelled) return;
    controller = await mod.mountGift3D(canvasHost, {
      wrapStyle: gift.wrapStyle,
      recipientName: gift.recipientName,
      groupName: group.name,
      onStageChange: syncStage,
    });
    if (cancelled) {
      controller.destroy();
      controller = null;
      return;
    }
    controller.setMuted(muted);
  }).catch((err) => {
    console.error('Failed to load 3D gift engine:', err);
    if (!cancelled) syncStage('opened');
  });

  return root;
}

// ---------------------------------------------------------------------------
// Views: Standalone "Under the Tree" iPad Gift Showcase
//   /tree                    - create showcase & view saved showcases
//   /tree/:id/edit/:token    - edit gifts, reset opened states, share QR/link
//   /tree/:id/:token         - full-screen iPad multi-box 3D showcase
// ---------------------------------------------------------------------------

function myTreesSection() {
  const host = h('div');
  const list = h('div', { class: 'door-grid' });
  const section = panel(
    h('h2', { class: 'mb-3' }, icon('tree-fill', 'me-2'), 'My gift showcases'),
    h('p', { class: 'text-muted small', text: 'Saved in this browser. Open the iPad display link under your tree, or edit gifts anytime.' }),
    list);
  const renderList = () => {
    clear(list);
    const items = loadTrees();
    if (!items.length) { section.remove(); return; }
    if (!section.isConnected) host.append(section);
    for (const t of items) {
      const forget = h('button', { type: 'button', class: 'btn btn-sm btn-outline-secondary btn-icon', 'aria-label': `Forget ${t.title}`, title: 'Forget this showcase' }, icon('x-lg'));
      forget.addEventListener('click', async () => {
        const ok = await inlineConfirm(forget, { question: 'Forget this showcase?', detail: 'Removes it from this browser only. Your links still work.', confirmText: 'Forget' });
        if (ok) { forgetTree(t.treeId); renderList(); }
      });
      list.append(door('gold hover',
        h('div', { class: 'd-flex justify-content-between align-items-start gap-2' },
          pill(t.giftCount ? `${t.giftCount} gift${t.giftCount === 1 ? '' : 's'}` : 'Under the tree', 'gold'),
          forget),
        h('h3', { class: 'calendar-door__title', text: t.title }),
        h('div', { class: 'd-grid gap-2 mt-2' },
          t.viewToken ? h('a', { class: 'btn btn-primary', href: withBase(`/tree/${enc(t.treeId)}/${enc(t.viewToken)}`) }, icon('tablet-landscape', 'me-1'), 'Open iPad display') : null,
          t.editToken ? h('a', { class: 'btn btn-outline-success', href: withBase(`/tree/${enc(t.treeId)}/edit/${enc(t.editToken)}`) }, icon('pencil', 'me-1'), 'Edit gifts') : null)));
    }
  };
  renderList();
  return { el: host, refresh: renderList };
}

function treeLinksCard({ tree, viewToken, editToken, isNew = false }) {
  const viewPath = viewToken ? `/tree/${enc(tree.id)}/${enc(viewToken)}` : null;
  const viewUrl = viewPath ? absoluteUrl(viewPath) : null;
  const editPath = editToken ? `/tree/${enc(tree.id)}/edit/${enc(editToken)}` : null;
  const editUrl = editPath ? absoluteUrl(editPath) : null;

  const shareViewBtn = viewUrl ? h('button', { type: 'button', class: 'btn btn-outline-success w-100 mb-2' },
    icon(navigator.share ? 'share' : 'clipboard', 'me-1'), 'Share / copy iPad link') : null;
  if (shareViewBtn) {
    shareViewBtn.addEventListener('click', () => shareLink(viewUrl, {
      title: tree.title,
      text: `Open "${tree.title}" under the Christmas tree:`,
      copiedMessage: 'iPad showcase link copied!',
    }));
  }

  const shareEditBtn = editUrl ? h('button', { type: 'button', class: 'btn btn-outline-secondary w-100 mb-2' },
    icon(navigator.share ? 'share' : 'clipboard', 'me-1'), 'Save edit link') : null;
  if (shareEditBtn) {
    shareEditBtn.addEventListener('click', () => shareLink(editUrl, {
      title: `Edit ${tree.title}`,
      text: 'Private edit link for my gift showcase:',
      copiedMessage: 'Private edit link copied!',
    }));
  }

  return panel(
    h('div', { class: 'd-flex align-items-center flex-wrap gap-2 mb-2' },
      pill(isNew ? 'Ready for the tree!' : 'iPad link', 'gold'),
      h('h2', { class: 'mb-0', text: tree.title })),
    viewUrl ? h('div', { class: 'row g-3 align-items-center mb-3' },
      h('div', { class: 'col-md-7' },
        h('p', { class: 'mb-2', text: 'Open this link on your iPad (or scan the QR code with the iPad camera) and place it under the Christmas tree:' }),
        h('a', { class: 'btn btn-primary btn-lg w-100 mb-2', href: withBase(viewPath) }, icon('tablet-landscape', 'me-2'), 'Open iPad gift display'),
        shareViewBtn,
        linkText(viewUrl, 'iPad display link')),
      h('div', { class: 'col-md-5 text-center' },
        qrCodeSlot(viewUrl, { caption: 'Scan with your iPad camera', size: 196 }))) : null,
    isNew && editUrl ? h('div', { class: 'warning-box mt-2' },
      h('p', { class: 'small mb-2' }, icon('key-fill', 'me-1'), h('strong', null, 'Your private edit link'), ' — keep it to change gifts or reset opened boxes later:'),
      shareEditBtn,
      linkText(editUrl, 'Private edit link'),
      h('a', { class: 'btn btn-link px-0 mt-1', href: withBase(editPath) }, icon('pencil', 'me-1'), 'Go to editor')) : null);
}

function treeEditorForm({ initialTree = null, initialGifts = null, submitLabel, onSubmit }) {
  const titleInput = h('input', {
    type: 'text',
    class: 'form-control form-control-lg',
    id: 'treeTitle',
    required: true,
    maxlength: TREE_TITLE_MAX,
    placeholder: 'Gifts under the tree 2026',
  });
  titleInput.value = initialTree ? initialTree.title : '';

  const subtitleInput = h('input', {
    type: 'text',
    class: 'form-control',
    id: 'treeSubtitle',
    maxlength: TREE_SUBTITLE_MAX,
    placeholder: 'Tap your gift box to unwrap it!',
  });
  subtitleInput.value = initialTree && initialTree.subtitle ? initialTree.subtitle : '';

  const defaultWrapOrder = ['crimson', 'emerald', 'midnight', 'gold'];
  let nextKey = 1;
  const rows = [];
  const rowsHost = h('div', { class: 'd-flex flex-column gap-3 mb-3' });

  function addGiftRow(initial = {}) {
    const rowKey = nextKey++;
    const idx = rows.length;
    const wrap = initial.wrapStyle || defaultWrapOrder[idx % defaultWrapOrder.length];
    const picker = wrapStylePicker(wrap, `treeWrap_${rowKey}`);

    const recipientInput = h('input', {
      type: 'text',
      class: 'form-control',
      id: `tgRecip_${rowKey}`,
      required: true,
      maxlength: NAME_MAX,
      placeholder: idx === 0 ? 'e.g. Nina' : (idx === 1 ? 'e.g. Alex' : 'Recipient name'),
    });
    recipientInput.value = initial.recipientName || '';

    const senderInput = h('input', {
      type: 'text',
      class: 'form-control',
      id: `tgSender_${rowKey}`,
      maxlength: TREE_SENDER_MAX,
      placeholder: 'e.g. Santa, Mom & Dad, Серёг (optional)',
    });
    senderInput.value = initial.senderName || '';

    const headInput = h('input', {
      type: 'text',
      class: 'form-control',
      id: `tgTitle_${rowKey}`,
      maxlength: GIFT_TITLE_MAX,
      placeholder: 'Optional headline on the greeting card',
    });
    headInput.value = initial.title || '';

    const msg = textareaWithCounter({
      id: `tgMsg_${rowKey}`,
      label: config.filesEnabled ? 'Card message / gift note (optional if PDF attached)' : 'Card message / gift note',
      value: initial.message || '',
      max: GIFT_MESSAGE_MAX,
      rows: 3,
      placeholder: 'Write your holiday message, riddle, or gift details…',
      required: !config.filesEnabled,
    });

    const filePicker = filePickerField({
      id: `tgFile_${rowKey}`,
      existingFile: initial.file || null,
      label: 'Attach PDF voucher or image (optional · QR code auto-generated)',
    });

    const codeInput = h('input', {
      type: 'text',
      class: 'form-control',
      id: `tgCode_${rowKey}`,
      maxlength: GIFT_CODE_MAX,
      autocomplete: 'off',
      placeholder: 'Optional gift card / voucher code (copyable + QR)',
    });
    codeInput.value = initial.giftCode || '';

    const urlInput = h('input', {
      type: 'url',
      class: 'form-control',
      id: `tgUrl_${rowKey}`,
      maxlength: GIFT_URL_MAX,
      inputmode: 'url',
      autocapitalize: 'off',
      spellcheck: 'false',
      placeholder: 'https://… (optional link — shows as button + QR code!)',
    });
    urlInput.value = initial.giftUrl || '';

    const numBadge = pill(`Gift #${idx + 1}`, idx % 2 === 0 ? 'red' : '');
    const openedBadge = initial.openedAt ? pill(`Opened ${formatDateTime(initial.openedAt)}`, 'gold') : null;
    const rmBtn = h('button', { type: 'button', class: 'btn btn-sm btn-outline-danger' }, icon('trash', 'me-1'), 'Remove');

    const card = door(idx % 2 === 0 ? '' : 'green',
      h('div', { class: 'd-flex justify-content-between align-items-center flex-wrap gap-2 mb-3' },
        h('div', { class: 'd-flex align-items-center gap-2' }, numBadge, openedBadge),
        rmBtn),
      h('div', { class: 'row g-3 mb-3' },
        h('div', { class: 'col-sm-6' },
          h('label', { class: 'form-label fw-bold', for: recipientInput.id }, 'For (name on the box) ', h('span', { class: 'text-danger', 'aria-hidden': 'true' }, '*')),
          recipientInput),
        h('div', { class: 'col-sm-6' },
          h('label', { class: 'form-label fw-bold', for: senderInput.id, text: 'From (optional signature)' }),
          senderInput)),
      picker.el,
      h('div', { class: 'mb-3' },
        h('label', { class: 'form-label fw-bold', for: headInput.id, text: 'Greeting card headline (optional)' }),
        headInput),
      msg.el,
      filePicker.el,
      h('div', { class: 'row g-3' },
        h('div', { class: 'col-sm-6' },
          h('label', { class: 'form-label fw-bold', for: codeInput.id, text: 'Gift code / PIN (optional)' }),
          codeInput),
        h('div', { class: 'col-sm-6' },
          h('label', { class: 'form-label fw-bold', for: urlInput.id, text: 'Gift link + QR code (optional)' }),
          urlInput)));

    const row = {
      id: initial.id || null,
      card,
      numBadge,
      rmBtn,
      recipientInput,
      msgInput: msg.textarea,
      getFileState: () => filePicker.getState(),
      getValue: () => {
        const fs = filePicker.getState();
        return {
          id: initial.id || undefined,
          recipientName: recipientInput.value.trim(),
          senderName: senderInput.value.trim() || null,
          wrapStyle: picker.value(),
          title: headInput.value.trim() || null,
          message: msg.textarea.value.trim(),
          giftCode: codeInput.value.trim() || null,
          giftUrl: urlInput.value.trim() || null,
          removeFile: fs.removeFile || undefined,
        };
      },
    };

    rmBtn.addEventListener('click', () => {
      if (rows.length <= 1) return;
      const pos = rows.indexOf(row);
      if (pos >= 0) rows.splice(pos, 1);
      card.remove();
      syncRowControls();
    });

    rows.push(row);
    rowsHost.append(card);
    syncRowControls();
  }

  const addBtn = h('button', { type: 'button', class: 'btn btn-outline-success w-100 mb-3' },
    icon('plus-circle', 'me-2'), 'Add another gift box');
  addBtn.addEventListener('click', () => {
    if (rows.length >= MAX_TREE_GIFTS) return;
    addGiftRow({});
  });

  function syncRowControls() {
    rows.forEach((r, i) => {
      r.numBadge.textContent = `Gift #${i + 1}`;
      r.rmBtn.disabled = rows.length <= 1;
      r.rmBtn.classList.toggle('d-none', rows.length <= 1);
    });
    addBtn.disabled = rows.length >= MAX_TREE_GIFTS;
    addBtn.classList.toggle('d-none', rows.length >= MAX_TREE_GIFTS);
  }

  if (Array.isArray(initialGifts) && initialGifts.length > 0) {
    initialGifts.forEach((g) => addGiftRow(g));
  } else {
    // Default to 2 contrasting gift boxes side-by-side (perfect for iPad under the tree!)
    addGiftRow({ wrapStyle: 'crimson' });
    addGiftRow({ wrapStyle: 'emerald' });
  }

  const submitBtn = h('button', { type: 'submit', class: 'btn btn-primary btn-lg w-100' },
    icon('gift-fill', 'me-2'), submitLabel);

  const form = h('form', { novalidate: true },
    h('div', { class: 'mb-3' },
      h('label', { class: 'form-label fw-bold', for: 'treeTitle' }, 'Title above the gifts ', h('span', { class: 'text-danger', 'aria-hidden': 'true' }, '*')),
      titleInput),
    h('div', { class: 'mb-4' },
      h('label', { class: 'form-label fw-bold', for: 'treeSubtitle', text: 'Subtitle / prompt (optional)' }),
      subtitleInput),
    rowsHost,
    addBtn,
    submitBtn);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const title = titleInput.value.trim();
    if (!title) { titleInput.focus(); toast('Please enter a title for the showcase.', 'error'); return; }
    const gifts = [];
    const filesMap = new Map();
    for (let i = 0; i < rows.length; i++) {
      const v = rows[i].getValue();
      const fs = rows[i].getFileState();
      if (!v.recipientName) {
        rows[i].recipientInput.focus();
        toast(`Please enter who Gift #${i + 1} is for.`, 'error');
        return;
      }
      if (!v.message && !fs.hasFile) {
        rows[i].msgInput.focus();
        toast(`Please write a message or attach a PDF / image for Gift #${i + 1}.`, 'error');
        return;
      }
      if (fs.file) filesMap.set(`file_${i}`, fs.file);
      gifts.push(v);
    }
    setBusy(submitBtn, true, filesMap.size > 0 ? 'Uploading & saving…' : 'Saving…');
    try {
      await onSubmit({ title, subtitle: subtitleInput.value.trim() || null, gifts }, filesMap);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy(submitBtn, false);
    }
  });

  return form;
}

function treeCreateView() {
  setTitle('Gifts under the tree');
  const saved = myTreesSection();
  const host = h('div');

  const form = treeEditorForm({
    submitLabel: 'Create 3D gift showcase',
    onSubmit: async (payload, filesMap) => {
      const data = await api.createTree(payload, filesMap);
      rememberTree({
        treeId: data.tree.id,
        title: data.tree.title,
        viewToken: data.viewToken,
        editToken: data.editToken,
        giftCount: data.gifts.length,
      });
      toast('Gift showcase created!');
      host.replaceChildren(treeLinksCard({
        tree: data.tree,
        viewToken: data.viewToken,
        editToken: data.editToken,
        isNew: true,
      }));
      saved.refresh();
      window.scrollTo({ top: 0 });
    },
  });

  host.append(panel(
    h('div', { class: 'd-flex align-items-center flex-wrap gap-2 mb-2' }, pill('Standalone · iPad ready', 'gold')),
    h('h1', null, icon('tree-fill', 'me-2'), 'Gifts under the tree'),
    h('p', { class: 'lead', text: 'Create 2 or more 3D gift boxes with names on each tag, put an iPad under your Christmas tree, and let everyone tap and unwrap their own box — complete with scannable QR codes!' }),
    form));

  return h('div', null, host, saved.el);
}

async function treeEditView({ id, token }) {
  let data;
  try {
    data = await api.getTree(id, token);
  } catch (err) {
    if (err.status === 401 || err.status === 403) {
      return errorPanel('This edit link is not valid', 'Check the private edit link you saved when creating the showcase.');
    }
    if (err.status === 404) {
      forgetTree(id);
      return errorPanel('Gift showcase not found', 'This showcase does not exist or has been deleted.');
    }
    throw err;
  }
  if (data.role !== 'edit') {
    return errorPanel('View-only link', 'This link is for displaying the gifts. Open your private edit link to make changes.');
  }

  const state = { tree: data.tree, gifts: data.gifts || [] };
  setTitle(`Edit · ${state.tree.title}`);
  rememberTree({ treeId: state.tree.id, title: state.tree.title, editToken: token, giftCount: state.gifts.length });

  const localSaved = findTree(state.tree.id);
  const root = h('div');

  function draw() {
    clear(root);
    const linksCard = localSaved && localSaved.viewToken
      ? treeLinksCard({ tree: state.tree, viewToken: localSaved.viewToken, editToken: token, isNew: false })
      : panel(
        h('div', { class: 'd-flex align-items-center flex-wrap gap-2 mb-2' }, pill('Editor', 'gold'), h('h1', { class: 'mb-0', text: state.tree.title })),
        h('p', { class: 'small text-muted mb-2', text: 'You can preview the iPad display directly or use the view-only iPad link you saved on creation.' }),
        h('a', { class: 'btn btn-primary', href: withBase(`/tree/${enc(state.tree.id)}/${enc(token)}`) }, icon('tablet-landscape', 'me-2'), 'Preview iPad display'));

    const form = treeEditorForm({
      initialTree: state.tree,
      initialGifts: state.gifts,
      submitLabel: 'Save changes',
      onSubmit: async (payload, filesMap) => {
        const res = await api.putTree(state.tree.id, token, payload, filesMap);
        state.tree = res.tree;
        state.gifts = res.gifts || [];
        rememberTree({ treeId: state.tree.id, title: state.tree.title, editToken: token, giftCount: state.gifts.length });
        toast('Showcase saved! Reload the iPad tab to see updates.');
        draw();
      },
    });

    const resetBtn = h('button', { type: 'button', class: 'btn btn-outline-secondary w-100' },
      icon('arrow-counterclockwise', 'me-1'), 'Reset all boxes to wrapped');
    resetBtn.addEventListener('click', async () => {
      const ok = await inlineConfirm(resetBtn, {
        question: 'Reset unwrapped status on all gifts?',
        detail: 'Every box will appear freshly wrapped again — handy after testing on the iPad.',
        confirmText: 'Yes, reset',
      });
      if (!ok) return;
      setBusy(resetBtn, true, 'Resetting…');
      try {
        const res = await api.resetTree(state.tree.id, token);
        state.tree = res.tree;
        state.gifts = res.gifts || [];
        toast('All gifts reset to wrapped!');
        draw();
      } catch (err) {
        toast(err.message, 'error');
        setBusy(resetBtn, false);
      }
    });

    const delBtn = h('button', { type: 'button', class: 'btn btn-link text-danger w-100' },
      icon('trash', 'me-1'), 'Delete showcase');
    delBtn.addEventListener('click', async () => {
      const ok = await inlineConfirm(delBtn, {
        question: 'Delete this gift showcase forever?',
        detail: 'All gifts and links will stop working immediately.',
        confirmText: 'Delete forever',
        danger: true,
        requireText: 'DELETE',
      });
      if (!ok) return;
      setBusy(delBtn, true, 'Deleting…');
      try {
        await api.deleteTree(state.tree.id, token);
        forgetTree(state.tree.id);
        toast('Showcase deleted');
        navigate('/tree');
      } catch (err) {
        toast(err.message, 'error');
        setBusy(delBtn, false);
      }
    });

    root.append(
      linksCard,
      panel(h('h2', { class: 'mb-3' }, icon('gift', 'me-2'), 'Edit gifts'), form),
      door('locked', pill('Reset or delete', 'grey'),
        h('div', { class: 'd-grid gap-2 mt-2' }, resetBtn, delBtn)));
  }

  draw();
  return root;
}

/** Full-screen iPad "Under the Tree" multi-box 3D display (/tree/:id/:token) */
async function treeDisplayView({ id, token }) {
  let data;
  try {
    data = await api.getTree(id, token);
  } catch (err) {
    if (err.status === 401 || err.status === 403) {
      return errorPanel('This gift showcase link is not valid', 'Check the link or QR code you scanned.');
    }
    if (err.status === 404) {
      return errorPanel('Gift showcase not found', 'This showcase does not exist or has been deleted.');
    }
    throw err;
  }

  const { tree, role } = data;
  const gifts = data.gifts || [];
  setTitle(tree.title);
  document.body.classList.add('is-gift-page', 'is-tree-display');
  if (role === 'view') rememberTree({ treeId: tree.id, title: tree.title, viewToken: token, giftCount: gifts.length });

  let muted = false;
  let shelfCtrl = null;
  let unwrapCtrl = null;
  let activeGift = null;
  let wakeLock = null;
  let destroyed = false;

  // Keep the iPad screen awake while placed under the Christmas tree (iPadOS 16.4+ / modern browsers)
  async function requestWakeLock() {
    if (destroyed || !navigator.wakeLock || typeof navigator.wakeLock.request !== 'function') return;
    try {
      wakeLock = await navigator.wakeLock.request('screen');
    } catch { /* user/browser declined or unsupported */ }
  }
  const onVisChange = () => {
    if (document.visibilityState === 'visible') requestWakeLock();
  };
  document.addEventListener('visibilitychange', onVisChange);
  requestWakeLock();

  onCleanup(() => {
    destroyed = true;
    document.removeEventListener('visibilitychange', onVisChange);
    if (wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; }
    if (shelfCtrl) { shelfCtrl.destroy(); shelfCtrl = null; }
    if (unwrapCtrl) { unwrapCtrl.destroy(); unwrapCtrl = null; }
    document.body.classList.remove('is-gift-page', 'is-tree-display');
  });

  // Ultra-minimal whisper-quiet floating corner controls (so the iPad under the tree
  // feels like a real magical floor scene rather than a cluttered web app).
  const soundIcon = icon('volume-up-fill');
  const soundBtn = h('button', {
    type: 'button',
    class: 'btn tree-icon-btn',
    'aria-pressed': 'false',
    'aria-label': 'Toggle festive sound effects',
    title: 'Sound',
  }, soundIcon);
  soundBtn.addEventListener('click', () => {
    muted = !muted;
    if (unwrapCtrl) unwrapCtrl.setMuted(muted);
    soundBtn.setAttribute('aria-pressed', String(muted));
    soundIcon.className = `bi bi-${muted ? 'volume-mute-fill' : 'volume-up-fill'}`;
  });

  const canFs = Boolean(document.documentElement.requestFullscreen);
  const fsBtn = canFs ? h('button', {
    type: 'button',
    class: 'btn tree-icon-btn',
    'aria-label': 'Toggle fullscreen',
    title: 'Fullscreen',
  }, icon('arrows-fullscreen')) : null;
  if (fsBtn) {
    fsBtn.addEventListener('click', async () => {
      try {
        if (!document.fullscreenElement) await document.documentElement.requestFullscreen();
        else await document.exitFullscreen();
      } catch { /* ignore */ }
    });
  }

  const backToShelfBtn = h('button', {
    type: 'button',
    class: 'btn tree-pill-btn d-none',
  }, icon('arrow-left', 'me-1'), 'All gifts');

  const topReplayBtn = h('button', {
    type: 'button',
    class: 'btn tree-icon-btn d-none',
    'aria-label': 'Replay 3D unwrapping',
    title: 'Replay',
  }, icon('arrow-counterclockwise'));

  const editLink = role === 'edit'
    ? h('a', { class: 'btn tree-icon-btn', href: withBase(`/tree/${enc(tree.id)}/edit/${enc(token)}`), 'aria-label': 'Edit gifts', title: 'Edit gifts' }, icon('pencil'))
    : null;

  const cornerBar = h('div', { class: 'tree-corner-bar' },
    h('div', { class: 'd-flex align-items-center gap-2' }, backToShelfBtn),
    h('div', { class: 'd-flex align-items-center gap-2' }, topReplayBtn, editLink, fsBtn, soundBtn));

  const bodyHost = h('div', { class: 'tree-body-host' });
  const root = h('div', { class: 'tree-experience' }, cornerBar, bodyHost);

  const engineUrl = new URL('gift3d.js', document.baseURI).href;

  function renderShelf() {
    activeGift = null;
    if (unwrapCtrl) { unwrapCtrl.destroy(); unwrapCtrl = null; }
    if (shelfCtrl) { shelfCtrl.destroy(); shelfCtrl = null; }
    backToShelfBtn.classList.add('d-none');
    topReplayBtn.classList.add('d-none');

    const header = h('div', { class: 'tree-floor-header' },
      h('h1', { class: 'tree-floor-header__title', text: tree.title }),
      tree.subtitle ? h('p', { class: 'tree-floor-header__sub', text: tree.subtitle }) : null);

    const canvasHost = h('div', { class: 'tree-floor-canvas-host' },
      h('div', { class: 'gift-stage-loading' },
        h('div', { class: 'spinner-border text-light', 'aria-hidden': 'true' }),
        h('div', { class: 'mt-2 small', text: 'Placing gifts under the tree…' })));

    const labelsLayer = h('div', { class: 'tree-floor-labels' });
    const labelButtons = gifts.map((g, idx) => {
      const opened = Boolean(g.openedAt);
      const btn = h('button', {
        type: 'button',
        class: `tree-floor-label${opened ? ' is-opened' : ''}`,
        'aria-label': `Open gift for ${g.recipientName}`,
      },
      h('span', { class: 'tree-floor-label__name' },
        g.recipientName,
        opened ? icon('check-circle-fill', 'ms-2 tree-floor-label__check') : null),
      g.senderName ? h('span', { class: 'tree-floor-label__from', text: `From ${g.senderName}` }) : null);

      btn.addEventListener('click', () => openBoxFocus(g));
      btn.addEventListener('pointerenter', () => { if (shelfCtrl) shelfCtrl.setHoverIndex(idx); });
      btn.addEventListener('pointerleave', () => { if (shelfCtrl) shelfCtrl.setHoverIndex(-1); });
      labelsLayer.append(btn);
      return btn;
    });

    const floorStage = h('div', { class: 'tree-floor-stage' }, canvasHost, labelsLayer);
    bodyHost.replaceChildren(header, floorStage);

    const floorItems = gifts.map((g) => ({
      wrapStyle: g.wrapStyle,
      recipientName: g.recipientName,
      senderName: g.senderName ?? null,
      opened: Boolean(g.openedAt),
    }));

    const mountToken = Symbol();
    bodyHost._mountToken = mountToken;
    import(engineUrl).then(async (mod) => {
      if (destroyed || bodyHost._mountToken !== mountToken) return;
      await new Promise((r) => requestAnimationFrame(r));
      if (destroyed || bodyHost._mountToken !== mountToken) return;
      shelfCtrl = await mod.mountGiftFloor3D(canvasHost, floorItems, {
        onSelect: (idx) => {
          if (gifts[idx]) openBoxFocus(gifts[idx]);
        },
        onLayout: (coords) => {
          labelsLayer.classList.add('is-projected');
          for (const c of coords) {
            const el = labelButtons[c.idx];
            if (!el) continue;
            el.style.left = `${Math.round(c.x)}px`;
            el.style.top = `${Math.round(c.y)}px`;
          }
        },
      });
      if (destroyed || bodyHost._mountToken !== mountToken) {
        shelfCtrl.destroy();
        shelfCtrl = null;
      }
      if (shelfCtrl && shelfCtrl.engine === 'css3d') {
        labelsLayer.classList.add('d-none');
      }
    }).catch((err) => console.error('Failed to mount 3D gift floor:', err));
  }

  function openBoxFocus(gift) {
    activeGift = gift;
    if (shelfCtrl) { shelfCtrl.destroy(); shelfCtrl = null; }
    if (unwrapCtrl) { unwrapCtrl.destroy(); unwrapCtrl = null; }
    backToShelfBtn.classList.remove('d-none');

    let openedSent = false;
    const fromLabel = gift.senderName ? `From ${gift.senderName}` : 'A special gift for you';

    const subtitleEl = h('p', { class: 'gift-hero__sub', text: 'Drag to spin the box · Tap the bow to untie the ribbon' });
    const hero = h('div', { class: 'gift-hero' },
      h('div', { class: 'gift-hero__eyebrow' }, icon('stars', 'me-1'), fromLabel),
      h('h1', { class: 'gift-hero__title', text: `For ${gift.recipientName}!` }),
      subtitleEl);

    const canvasHost = h('div', { class: 'gift-stage-canvas-host' },
      h('div', { class: 'gift-stage-loading' },
        h('div', { class: 'spinner-border text-light', 'aria-hidden': 'true' }),
        h('div', { class: 'mt-2 small', text: 'Preparing your 3D gift…' })));
    const dragHint = h('div', { class: 'gift-stage-hint', 'aria-hidden': 'true' },
      icon('arrows-move', 'me-1'), 'Drag to spin · Tap to unwrap');
    const stageWrap = h('div', { class: `gift-stage-wrap gift-stage-wrap--darkfloor gift-stage-wrap--${gift.wrapStyle || 'crimson'}` },
      canvasHost, dragHint);

    const step1 = h('span', { class: 'gift-step gift-step--active' }, icon('1-circle-fill', 'me-1'), 'Untie ribbon');
    const step2 = h('span', { class: 'gift-step' }, icon('2-circle-fill', 'me-1'), 'Open lid');
    const step3 = h('span', { class: 'gift-step' }, icon('3-circle-fill', 'me-1'), 'Your gift');
    const stepsBar = h('div', { class: 'gift-steps', 'aria-hidden': 'true' }, step1, step2, step3);

    const actionBtn = h('button', { type: 'button', class: 'btn btn-gift-action' },
      icon('gift-fill', 'me-2'), 'Pull the ribbon');
    const controls = h('div', { class: 'gift-controls' }, stepsBar, actionBtn);

    let safeHost = '';
    if (gift.giftUrl) {
      try { safeHost = new URL(gift.giftUrl).hostname; } catch { safeHost = ''; }
    }

    // Optional copyable gift/voucher code box
    let codeBlock = null;
    if (gift.giftCode) {
      const copyCodeBtn = h('button', { type: 'button', class: 'btn btn-sm btn-outline-success' },
        icon('clipboard', 'me-1'), 'Copy');
      copyCodeBtn.addEventListener('click', async () => {
        const ok = await copyText(gift.giftCode);
        toast(ok ? 'Gift code copied!' : 'Copy the code manually', ok ? 'success' : 'error');
      });
      codeBlock = h('div', { class: 'gift-code-box mt-3' },
        h('div', { class: 'small text-muted fw-bold text-uppercase mb-1', text: 'Gift code' }),
        h('div', { class: 'd-flex align-items-center justify-content-between gap-2 flex-wrap' },
          h('code', { class: 'gift-code-box__val', text: gift.giftCode }),
          copyCodeBtn));
    }

    const treeFileUrl = gift.file
      ? absoluteUrl(`/api/trees/${enc(tree.id)}/gifts/${enc(gift.id)}/file?t=${enc(token)}`)
      : null;
    const fileBlock = giftFileRevealBlock({ file: gift.file, fileUrl: treeFileUrl, showQr: true });

    // QR code: ideal on iPad so the recipient scans the link (or voucher code) straight to their phone!
    let qrSection = null;
    if (gift.giftUrl) {
      qrSection = h('div', { class: 'gift-card-link-box mt-3 text-center' },
        !gift.file ? qrCodeSlot(gift.giftUrl, { caption: 'Scan with your phone to open', size: 184 }) : null,
        h('a', {
          class: 'btn btn-success btn-lg w-100 mt-2',
          href: gift.giftUrl,
          target: '_blank',
          rel: 'noopener noreferrer',
        }, icon('box-arrow-up-right', 'me-2'), 'Open gift link'),
        safeHost ? h('p', { class: 'small text-muted mt-1 mb-0', text: safeHost }) : null);
    } else if (gift.giftCode && !gift.file) {
      qrSection = h('div', { class: 'mt-3 text-center' },
        qrCodeSlot(gift.giftCode, { caption: 'Scan gift code with your phone', size: 164, compact: true }));
    }

    const cardReplayBtn = h('button', { type: 'button', class: 'btn btn-outline-success' },
      icon('arrow-counterclockwise', 'me-1'), 'Replay 3D unwrapping');
    const cardBackBtn = h('button', { type: 'button', class: 'btn btn-primary' },
      icon('tree-fill', 'me-1'), 'Back to gifts under the tree');
    cardBackBtn.addEventListener('click', () => {
      renderShelf();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });

    const revealCardEl = h('section', { class: 'gift-reveal-wrap d-none', 'aria-live': 'polite' },
      h('div', { class: 'gift-reveal-card' },
        h('div', { class: 'gift-wax-seal', 'aria-hidden': 'true' }, icon('gift-fill')),
        h('div', { class: 'text-center mb-3' },
          pill(fromLabel, 'gold'),
          h('h2', { class: 'gift-reveal-card__title', text: gift.title || `Happy Holidays, ${gift.recipientName}!` })),
        gift.message ? h('div', { class: 'gift-card-message-wrap' },
          h('div', { class: 'gift-card-message', text: gift.message })) : null,
        fileBlock,
        codeBlock,
        qrSection,
        h('div', { class: 'd-flex flex-wrap justify-content-center gap-2 mt-4' },
          cardBackBtn,
          cardReplayBtn)));

    bodyHost.replaceChildren(h('div', { class: 'gift-experience tree-unwrap-focus' }, hero, stageWrap, controls, revealCardEl));
    window.scrollTo({ top: 0, behavior: 'smooth' });

    function syncStage(stage) {
      step1.className = 'gift-step' + (stage === 'wrapped' || stage === 'untying' ? ' gift-step--active' : ' gift-step--done');
      step2.className = 'gift-step' + (stage === 'untied' || stage === 'opening' ? ' gift-step--active' : (stage === 'opened' ? ' gift-step--done' : ''));
      step3.className = 'gift-step' + (stage === 'opened' ? ' gift-step--active gift-step--done' : '');
      topReplayBtn.classList.toggle('d-none', stage === 'wrapped');
      dragHint.classList.toggle('is-faded', stage === 'opening' || stage === 'opened');

      if (stage === 'wrapped') {
        subtitleEl.textContent = 'Drag to spin the box · Tap the bow to untie the ribbon';
        controls.classList.remove('d-none');
        actionBtn.disabled = false;
        actionBtn.className = 'btn btn-gift-action';
        actionBtn.replaceChildren(icon('gift-fill', 'me-2'), 'Pull the ribbon');
        revealCardEl.classList.add('d-none');
        revealCardEl.classList.remove('is-visible');
        stageWrap.classList.remove('is-opened');
      } else if (stage === 'untying') {
        subtitleEl.textContent = 'Untying the satin bow…';
        actionBtn.disabled = true;
        actionBtn.replaceChildren(h('span', { class: 'spinner-border spinner-border-sm me-2', 'aria-hidden': 'true' }), 'Untying ribbon…');
      } else if (stage === 'untied') {
        subtitleEl.textContent = 'Warm light is glowing inside! Tap the box to open it';
        actionBtn.disabled = false;
        actionBtn.className = 'btn btn-gift-action btn-gift-action--gold';
        actionBtn.replaceChildren(icon('stars', 'me-2'), 'Open the gift box!');
      } else if (stage === 'opening') {
        subtitleEl.textContent = 'Unwrapping your surprise…';
        actionBtn.disabled = true;
        actionBtn.replaceChildren(h('span', { class: 'spinner-border spinner-border-sm me-2', 'aria-hidden': 'true' }), 'Unwrapping…');
      } else if (stage === 'opened') {
        subtitleEl.textContent = `Happy Holidays, ${gift.recipientName}!`;
        controls.classList.add('d-none');
        stageWrap.classList.add('is-opened');
        revealCardEl.classList.remove('d-none');
        requestAnimationFrame(() => revealCardEl.classList.add('is-visible'));

        if (!openedSent) {
          openedSent = true;
          api.openTreeGift(tree.id, token, gift.id).then((res) => {
            if (res && res.openedAt) gift.openedAt = res.openedAt;
          }).catch(() => {});
        }
      }
    }

    actionBtn.addEventListener('click', () => { if (unwrapCtrl) unwrapCtrl.advance(); });
    const doReplay = () => {
      if (!unwrapCtrl) return;
      unwrapCtrl.replay();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    };
    topReplayBtn.onclick = doReplay;
    cardReplayBtn.addEventListener('click', doReplay);

    const mountToken = Symbol();
    bodyHost._mountToken = mountToken;
    import(engineUrl).then(async (mod) => {
      if (destroyed || bodyHost._mountToken !== mountToken) return;
      await new Promise((r) => requestAnimationFrame(r));
      if (destroyed || bodyHost._mountToken !== mountToken) return;
      unwrapCtrl = await mod.mountGift3D(canvasHost, {
        wrapStyle: gift.wrapStyle,
        recipientName: gift.recipientName,
        senderName: gift.senderName ?? null,
        groupName: tree.title,
        darkFloor: true,
        onStageChange: syncStage,
      });
      if (destroyed || bodyHost._mountToken !== mountToken) {
        unwrapCtrl.destroy();
        unwrapCtrl = null;
        return;
      }
      unwrapCtrl.setMuted(muted);
    }).catch((err) => {
      console.error('Failed to mount 3D gift:', err);
      if (!destroyed && bodyHost._mountToken === mountToken) syncStage('opened');
    });
  }

  backToShelfBtn.addEventListener('click', () => {
    if (activeGift) {
      renderShelf();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  });

  renderShelf();
  return root;
}

// ---- Anonymous notes --------------------------------------------------------
function notesSection(group, token, giftee) {
  const toGifteeList = h('div', { class: 'notes-thread', role: 'log', 'aria-live': 'polite', 'aria-label': `Notes with ${giftee.name}` });
  const fromSantaList = h('div', { class: 'notes-thread', role: 'log', 'aria-live': 'polite', 'aria-label': 'Notes with your Secret Santa' });
  const state = { toGiftee: [], fromSanta: [] };
  const composers = {
    giftee: noteComposer('giftee', `Ask ${giftee.name} something, anonymously…`, 'noteToGiftee'),
    santa: noteComposer('santa', 'Reply to your Secret Santa…', 'noteToSanta'),
  };

  function renderThread(list, messages, mineRole, otherLabel) {
    clear(list);
    if (!messages.length) {
      list.append(h('p', { class: 'muted-note mb-0 text-center p-2', text: 'No notes yet.' }));
      return;
    }
    for (const m of messages) {
      const mine = m.fromRole === mineRole;
      list.append(h('div', { class: 'note' + (mine ? ' note--mine' : '') },
        h('span', { text: m.body }),
        h('span', { class: 'note__meta', text: `${mine ? 'You' : otherLabel} · ${formatDateTime(m.createdAt)}` })));
    }
    list.scrollTop = list.scrollHeight;
  }

  function applyMessages(data) {
    state.toGiftee = Array.isArray(data.toGiftee) ? data.toGiftee : [];
    state.fromSanta = Array.isArray(data.fromSanta) ? data.fromSanta : [];
    renderThread(toGifteeList, state.toGiftee, 'santa', giftee.name);
    renderThread(fromSantaList, state.fromSanta, 'giftee', 'Your Secret Santa');
    composers.giftee.setFull(state.toGiftee.length >= NOTE_THREAD_MAX);
    composers.santa.setFull(state.fromSanta.length >= NOTE_THREAD_MAX);
  }

  let loading = false;
  async function refresh(silent = true) {
    if (loading) return;
    loading = true;
    try {
      applyMessages(await api.getMessages(group.id, token));
    } catch (err) {
      if (!silent) toast(err.message, 'error');
    } finally {
      loading = false;
    }
  }

  for (const key of Object.keys(composers)) {
    composers[key].onSend(async (body) => {
      await api.sendMessage(group.id, token, key, body);
      toast('Note sent');
      await refresh(false);
    });
  }

  // Poll every 20s while the tab is visible.
  let timer = null;
  const startPolling = () => { if (!timer) timer = setInterval(() => { if (document.visibilityState === 'visible') refresh(true); }, NOTES_POLL_MS); };
  const stopPolling = () => { if (timer) { clearInterval(timer); timer = null; } };
  const onVisibility = () => { if (document.visibilityState === 'visible') { refresh(true); startPolling(); } else stopPolling(); };
  document.addEventListener('visibilitychange', onVisibility);
  startPolling();
  onNotesCleanup(() => { stopPolling(); document.removeEventListener('visibilitychange', onVisibility); });

  refresh(false);

  return panel(
    h('h2', null, icon('chat-heart', 'me-2'), 'Anonymous notes'),
    h('p', { class: 'small text-muted', text: 'Nobody can see who wrote a note. New notes appear automatically.' }),
    h('div', { class: 'row g-3' },
      h('div', { class: 'col-md-6' }, door('', pill('Ask your giftee anonymously', 'red'),
        h('h3', { class: 'calendar-door__title h5' }, 'To ', h('span', { text: giftee.name })),
        h('p', { class: 'small text-muted', text: `${giftee.name} sees these as "Your Secret Santa asks…".` }),
        toGifteeList, composers.giftee.el)),
      h('div', { class: 'col-md-6' }, door('green', pill('From your Secret Santa'),
        h('h3', { class: 'calendar-door__title h5', text: 'From your Secret Santa' }),
        h('p', { class: 'small text-muted', text: 'Questions from the person gifting you. Reply without learning who it is.' }),
        fromSantaList, composers.santa.el))));
}

function noteComposer(thread, placeholder, id) {
  const ta = h('textarea', { class: 'form-control', id, rows: 2, maxlength: NOTE_MAX, placeholder, 'aria-label': placeholder });
  const count = h('span', { class: 'char-count', text: `0 / ${NOTE_MAX}` });
  ta.addEventListener('input', () => { count.textContent = `${ta.value.length} / ${NOTE_MAX}`; });
  const send = h('button', { type: 'submit', class: 'btn btn-primary' }, icon('send', 'me-1'), 'Send');
  const full = h('div', { class: 'form-text text-danger d-none', text: `No more notes can be sent here (${NOTE_THREAD_MAX} max).` });
  const form = h('form', { class: 'mt-2', novalidate: true }, ta,
    h('div', { class: 'd-flex justify-content-between align-items-center mt-2' }, count, send), full);
  let handler = null;
  ta.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') form.requestSubmit(); });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const body = ta.value.trim();
    if (!body) { ta.focus(); return; }
    if (!handler) return;
    setBusy(send, true, 'Sending…');
    try {
      await handler(body);
      ta.value = '';
      count.textContent = `0 / ${NOTE_MAX}`;
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy(send, false);
    }
  });
  return {
    el: form,
    onSend(fn) { handler = fn; },
    setFull(isFull) {
      full.classList.toggle('d-none', !isFull);
      ta.disabled = isFull;
      send.disabled = isFull;
    },
  };
}

// ---------------------------------------------------------------------------
// View: Organizer page  /g/:id/admin/:token
//
// Mobile-first: a single column with ONE primary action card at the top
// (share the join link until 3 people joined, then "Draw names"), a plain
// participants list, and everything else (exclusions, edit details, reset,
// delete) behind a "More options" disclosure.
// ---------------------------------------------------------------------------
async function adminView({ id, token }) {
  let data;
  try {
    data = await api.getAdmin(id, token);
  } catch (err) {
    // Drop dead links from "My groups" so they are not offered again.
    if (err.status === 401 || err.status === 403) {
      forgetGroup(id, 'admin');
      return errorPanel('This organizer link is not valid', 'The link may be incomplete. Check the link you saved when creating the group.');
    }
    if (err.status === 404) {
      forgetGroup(id, 'admin');
      forgetGroup(id, 'participant');
      return errorPanel('Group not found', 'This group does not exist or has already been deleted.');
    }
    throw err;
  }
  const state = { group: data.group, participants: data.participants || [], exclusions: data.exclusions || [], drawError: null };
  setTitle(`Organizer · ${state.group.name}`);
  rememberGroup({ groupId: state.group.id, name: state.group.name, role: 'admin', token });

  const headerHost = h('div');
  const actionHost = h('div');
  const participantsHost = h('div');
  const exclusionsHost = h('div');
  const detailsHost = h('div');
  const dangerHost = h('div');

  // The disclosure element is created once so its open/closed state survives re-renders.
  const more = h('details', { class: 'calendar-door calendar-door--blue more-options' },
    h('summary', null, h('span', null, icon('sliders', 'me-2'), 'More options'), icon('chevron-down')),
    h('div', { class: 'mt-3' }, exclusionsHost, detailsHost, dangerHost));

  const ctx = {
    state,
    token,
    rerender: null,
    // Opens "More options" and brings the exclusions card into view (used by the 422 path).
    showExclusions() {
      more.open = true;
      const card = exclusionsHost.firstElementChild;
      if (!card) return;
      card.scrollIntoView({ block: 'start', behavior: 'smooth' });
      const focusable = card.querySelector('select, button:not([disabled])');
      if (focusable) focusable.focus({ preventScroll: true });
    },
  };
  // Re-renders everything except the details form (so unsaved edits survive
  // participant/exclusion changes); the details form re-renders itself on save.
  ctx.rerender = () => {
    headerHost.replaceChildren(adminHeader(state));
    actionHost.replaceChildren(primaryActionCard(ctx));
    participantsHost.replaceChildren(participantsCard(ctx));
    exclusionsHost.replaceChildren(exclusionsCard(ctx));
    dangerHost.replaceChildren(dangerZoneCard(ctx));
  };
  const rerenderDetails = () => detailsHost.replaceChildren(editDetailsCard(ctx, () => { ctx.rerender(); rerenderDetails(); }));
  ctx.rerender();
  rerenderDetails();

  // No refresh button: the participant list refreshes itself every 30 s while
  // the tab is visible, and whenever the window regains focus.
  let timer = null;
  const silentReload = () => { if (document.visibilityState === 'visible') reloadAdmin(ctx, { silent: true }); };
  const startPolling = () => { if (!timer) timer = setInterval(silentReload, ADMIN_POLL_MS); };
  const stopPolling = () => { if (timer) { clearInterval(timer); timer = null; } };
  const onVisibility = () => { if (document.visibilityState === 'visible') { silentReload(); startPolling(); } else stopPolling(); };
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('focus', silentReload);
  startPolling();
  onCleanup(() => { stopPolling(); document.removeEventListener('visibilitychange', onVisibility); window.removeEventListener('focus', silentReload); });

  return h('div', { class: 'admin-page' }, headerHost, actionHost, participantsHost, more);
}

function adminHeader(state) {
  const { group, participants } = state;
  return panel(
    h('div', { class: 'd-flex align-items-center flex-wrap gap-2 mb-2' }, statusPill(group.status), pill(`${participants.length} joined`, 'grey')),
    h('h1', { text: group.name }),
    groupMeta(group, [group.status === 'drawn' ? null
      : metaRow('shuffle', 'Draw', group.drawDate ? `automatically on ${formatDate(group.drawDate)}` : 'when you press the button')]),
    group.status === 'drawn' && group.drawnAt ? h('p', { class: 'small text-muted mt-2 mb-0', text: `Names drawn on ${formatDateTime(group.drawnAt)}.` }) : null);
}

/** "N people were emailed their envelope." - counts participants with notifiedAt; null when nobody left an email. */
function emailedLine(state) {
  if (!emailOn(state.group)) return null;
  const withEmail = state.participants.filter((p) => p.email).length;
  if (!withEmail) return null;
  const notified = state.participants.filter((p) => p.notifiedAt).length;
  const people = (n) => (n === 1 ? '1 person was' : `${n} people were`);
  let text;
  if (notified >= withEmail) text = `${people(notified)} emailed their envelope.`;
  else if (notified === 0) text = `Emails are on their way to the ${withEmail === 1 ? '1 person' : `${withEmail} people`} who left an address.`;
  else text = `${people(notified)} emailed their envelope so far (${withEmail} left an email).`;
  return h('p', { class: 'status-line' }, icon('envelope-check', 'me-1'), text);
}

function shareJoinLink(group) {
  return shareLink(absoluteUrl(`/g/${enc(group.id)}`), {
    title: `Secret Santa: ${group.name}`,
    text: `Join our Secret Santa "${group.name}" - add your name and wishlist here:`,
    copiedMessage: 'Join link copied - paste it in your group chat',
  });
}

/** One primary action: share the join link (< 3 people) or draw names (>= 3). */
function primaryActionCard(ctx) {
  const { state, token, rerender } = ctx;
  const { group, participants } = state;
  const drawn = group.status === 'drawn';
  const joinPath = `/g/${enc(group.id)}`;
  const n = participants.length;

  if (drawn) {
    return door('solved action-card', pill('Drawn', 'gold'),
      h('h3', { class: 'calendar-door__title', text: 'Names have been drawn' }),
      h('p', { class: 'status-line' }, 'Everyone can now open their personal link to see who they are gifting. ', h('strong', null, 'You cannot see the assignments'), ' - that is the point of Secret Santa.'),
      emailedLine(state),
      h('p', { class: 'small text-muted mb-0', text: 'Need to change something? Reset the draw under "More options".' }));
  }

  const canDraw = n >= 3;
  const auto = group.drawDate ? formatDate(group.drawDate) : null;
  let statusText;
  if (canDraw) statusText = auto ? `${n} people are in. Names will be drawn automatically on ${auto}. You can also draw now.` : `${n} people are in. Drawing closes the group for new joins.`;
  else statusText = auto ? `${n} of 3 joined so far. Names will be drawn automatically on ${auto} once at least 3 people have joined. Send everyone the join link.` : `${n} of 3 joined so far. Send everyone the join link.`;
  const card = door(canDraw ? 'green action-card' : 'action-card', pill(canDraw ? 'Ready' : 'Invite', canDraw ? '' : 'red'),
    h('h3', { class: 'calendar-door__title', text: canDraw ? 'Ready to draw' : 'Invite people' }),
    h('p', { class: 'status-line', text: statusText }));

  const alertHost = h('div');
  if (state.drawError) {
    alertHost.append(alertBox('warning', icon('exclamation-triangle-fill', 'me-1'), h('strong', null, 'The draw is not possible with these exclusions. '),
      state.drawError, ' Remove one of the pairs under "Who must not draw whom" and try again.'));
  }

  const shareBtn = h('button', { type: 'button', class: `btn ${canDraw ? 'btn-outline-success' : 'btn-primary btn-lg'} w-100` },
    icon(navigator.share ? 'share' : 'clipboard', 'me-1'), 'Share join link');
  shareBtn.addEventListener('click', () => shareJoinLink(group));

  const drawBtn = h('button', { type: 'button', class: 'btn btn-primary btn-lg w-100' }, icon('shuffle', 'me-1'), 'Draw names');
  drawBtn.addEventListener('click', async () => {
    const ex = state.exclusions.length;
    const ok = await inlineConfirm(drawBtn, {
      question: `Really draw names for ${n} people?`,
      detail: `${ex ? `${ex} exclusion pair${ex === 1 ? '' : 's'} will be honoured. ` : ''}Joining closes. You can reset later if needed.`,
      confirmText: 'Yes, draw',
    });
    if (!ok) return;
    setBusy(drawBtn, true, 'Drawing…');
    try {
      const data = await api.draw(group.id, token);
      state.group = data.group;
      state.drawError = null;
      toast('Names drawn! Tell everyone to open their envelope.');
      rerender();
    } catch (err) {
      setBusy(drawBtn, false);
      if (err.status === 422) {
        // Persistent, visible error state + take the organizer to the exclusions.
        state.drawError = err.message;
        rerender();
        ctx.showExclusions();
        return;
      }
      toast(err.message, 'error');
      if (err.status === 409) await reloadAdmin(ctx);
    }
  });

  card.append(
    alertHost,
    h('div', { class: 'd-grid gap-2 mb-3' }, canDraw ? [drawBtn, shareBtn] : shareBtn),
    h('p', { class: 'hint-line mb-1', text: 'Join link (tap to copy):' }),
    linkText(absoluteUrl(joinPath), 'Join link'),
  );
  return card;
}

async function reloadAdmin(ctx, { silent = false } = {}) {
  const { state, token, rerender } = ctx;
  // A background refresh never interrupts an inline confirmation or a pending save.
  if (silent && document.querySelector('.admin-page .inline-confirm, .admin-page .btn[disabled] .spinner-border')) return;
  try {
    const data = await api.getAdmin(state.group.id, token);
    const next = { group: data.group, participants: data.participants || [], exclusions: data.exclusions || [] };
    const changed = JSON.stringify(next) !== JSON.stringify({ group: state.group, participants: state.participants, exclusions: state.exclusions });
    if (silent && !changed) return;
    Object.assign(state, next);
    rerender();
  } catch { /* keep current state */ }
}

function participantsCard(ctx) {
  const { state, token, rerender } = ctx;
  const { group, participants } = state;
  const drawn = group.status === 'drawn';
  const card = door('green', pill(`${participants.length} participant${participants.length === 1 ? '' : 's'}`),
    h('h3', { class: 'calendar-door__title', text: 'Participants' }));

  if (!participants.length) {
    card.append(h('p', { class: 'muted-note mb-0', text: 'Nobody has joined yet. Share the join link!' }));
    return card;
  }
  const list = h('ul', { class: 'list-group participant-list' });
  for (const p of participants) {
    const remove = drawn ? null : h('button', { type: 'button', class: 'btn btn-link text-danger', 'aria-label': `Remove ${p.name}` }, 'Remove');
    if (remove) remove.addEventListener('click', async () => {
      const ok = await inlineConfirm(remove, { question: `Remove ${p.name}?`, detail: 'Their personal link stops working and their wishlist is deleted. They can join again with the join link.', confirmText: 'Remove', danger: true });
      if (!ok) return;
      setBusy(remove, true, '');
      try {
        await api.removeParticipant(group.id, token, p.id);
        state.participants = state.participants.filter((x) => x.id !== p.id);
        state.exclusions = state.exclusions.filter((x) => x.aId !== p.id && x.bId !== p.id);
        toast(`${p.name} removed`);
        rerender();
      } catch (err) {
        toast(err.message, 'error');
        setBusy(remove, false);
      }
    });
    const details = p.wishlist && p.wishlist.trim()
      ? h('details', null, h('summary', null, icon('card-list', 'me-1'), 'Wishlist'), h('pre', { class: 'wishlist-text mb-2', text: p.wishlist }))
      : null;
    // Envelope: this person left an email and gets their envelope link by mail.
    let mail = null;
    if (p.email && emailOn(group)) {
      const label = p.notifiedAt ? 'Emailed' : 'Will be emailed';
      mail = h('i', { class: `bi ${p.notifiedAt ? 'bi-envelope-check-fill' : 'bi-envelope'} participant-mail ms-2`, title: label, role: 'img', 'aria-label': label });
    }
    list.append(h('li', { class: 'list-group-item' },
      h('div', { class: 'flex-grow-1 min-w-0' }, h('div', { class: 'fw-bold' }, h('span', { text: p.name }), mail), details),
      remove));
  }
  card.append(list);
  if (drawn) card.append(h('p', { class: 'hint-line mb-0', text: 'Locked after the draw.' }));
  return card;
}

function exclusionsCard(ctx) {
  const { state } = ctx;
  const { group, participants, exclusions } = state;
  const drawn = group.status === 'drawn';
  const nameOf = (pid) => (participants.find((p) => p.id === pid) || {}).name || 'Unknown';
  const card = door(state.drawError ? 'gold' : '', pill('Exclusions', 'red'), h('h3', { class: 'calendar-door__title', text: 'Who must not draw whom' }),
    h('p', { class: 'small text-muted', text: 'Add pairs that should not be matched with each other (couples, siblings, people who gifted each other last year). If Ana can\'t draw Ben, Ben can\'t draw Ana either. Don\'t exclude too many pairs - each person needs at least two people they could draw.' }));

  const list = h('div', { class: 'pair-list' });
  if (!exclusions.length) list.append(h('p', { class: 'muted-note small mb-2', text: 'No exclusions.' }));
  for (const ex of exclusions) {
    const rm = h('button', { type: 'button', class: 'btn btn-sm btn-outline-danger btn-icon', disabled: drawn, 'aria-label': `Remove exclusion ${nameOf(ex.aId)} and ${nameOf(ex.bId)}` }, icon('x-lg'));
    rm.addEventListener('click', async () => {
      rm.disabled = true;
      const next = exclusions.filter((x) => !(x.aId === ex.aId && x.bId === ex.bId));
      await saveExclusions(ctx, next);
      rm.disabled = false;
    });
    list.append(h('div', { class: 'pair' },
      h('span', null, icon('people-fill', 'me-1'), h('span', { text: nameOf(ex.aId) }), ' ', icon('arrow-left-right', 'mx-1'), ' ', h('span', { text: nameOf(ex.bId) })),
      rm));
  }
  card.append(list);

  if (drawn) {
    card.append(h('p', { class: 'small text-muted mb-0', text: 'Exclusions are locked after the draw.' }));
    return card;
  }
  if (participants.length < 2) {
    card.append(h('p', { class: 'small text-muted mb-0', text: 'At least two participants are needed to add an exclusion.' }));
    return card;
  }

  const makeSelect = (id, label) => {
    const sel = h('select', { class: 'form-select', id, 'aria-label': label }, h('option', { value: '', text: label }));
    for (const p of participants) sel.append(h('option', { value: p.id, text: p.name }));
    return sel;
  };
  const selA = makeSelect('exclA', 'First person');
  const selB = makeSelect('exclB', 'Second person');
  const add = h('button', { type: 'submit', class: 'btn btn-success w-100' }, icon('plus-lg', 'me-1'), 'Add pair');
  const form = h('form', { class: 'row g-2 align-items-end', novalidate: true },
    h('div', { class: 'col-sm-5' }, h('label', { class: 'form-label small fw-bold', for: 'exclA', text: 'This person' }), selA),
    h('div', { class: 'col-sm-5' }, h('label', { class: 'form-label small fw-bold', for: 'exclB', text: 'must not draw' }), selB),
    h('div', { class: 'col-sm-2' }, add));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const a = selA.value; const b = selB.value;
    if (!a || !b) { toast('Pick two people.', 'error'); return; }
    if (a === b) { toast('Pick two different people.', 'error'); return; }
    const exists = exclusions.some((x) => (x.aId === a && x.bId === b) || (x.aId === b && x.bId === a));
    if (exists) { toast('That pair is already excluded.', 'error'); return; }
    setBusy(add, true, 'Saving…');
    await saveExclusions(ctx, [...exclusions, { aId: a, bId: b }]);
    setBusy(add, false);
  });
  card.append(form);
  return card;
}

async function saveExclusions(ctx, next) {
  const { state, token, rerender } = ctx;
  try {
    const data = await api.setExclusions(state.group.id, token, next);
    state.exclusions = Array.isArray(data && data.exclusions) ? data.exclusions : next;
    state.drawError = null; // the set changed; the previous "impossible" verdict no longer applies
    toast('Exclusions saved');
    rerender();
  } catch (err) {
    toast(err.message, 'error');
    if (err.status === 409) await reloadAdmin(ctx);
  }
}

function editDetailsCard(ctx, rerender) {
  const { state, token } = ctx;
  const fields = groupDetailsFields(state.group, { flat: true });
  const save = h('button', { type: 'submit', class: 'btn btn-success w-100' }, icon('save', 'me-1'), 'Save details');
  const form = h('form', { novalidate: true }, fields.el, save);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const body = fields.values();
    if (!body.name) { fields.name.focus(); toast('The group needs a name.', 'error'); return; }
    // An unchanged draw date is not re-sent: a past one (automatic draw still
    // waiting for 3 people) would otherwise be refused as "in the past".
    if ('drawDate' in body && body.drawDate === (state.group.drawDate || null)) delete body.drawDate;
    setBusy(save, true, 'Saving…');
    try {
      const data = await api.patchGroup(state.group.id, token, body);
      state.group = { ...state.group, ...data.group };
      updateGroupName(state.group.id, state.group.name);
      setTitle(`Organizer · ${state.group.name}`);
      toast('Details saved');
      rerender();
    } catch (err) {
      toast(err.message, 'error');
      setBusy(save, false);
    }
  });
  return door('blue', pill('Details', 'grey'), h('h3', { class: 'calendar-door__title', text: 'Edit group details' }), form);
}

/** Reset and delete live here, out of the way of the primary action. */
function dangerZoneCard(ctx) {
  const { state, token, rerender } = ctx;
  const { group } = state;
  const drawn = group.status === 'drawn';

  const resetBtn = h('button', { type: 'button', class: 'btn btn-outline-secondary w-100', disabled: !drawn }, icon('arrow-counterclockwise', 'me-1'), 'Reset draw');
  resetBtn.addEventListener('click', async () => {
    const ok = await inlineConfirm(resetBtn, {
      question: 'Really reset the draw?',
      detail: 'All assignments, gifts and anonymous notes are deleted and joining reopens. Participants keep their personal links and wishlists.',
      confirmText: 'Yes, reset',
      danger: true,
    });
    if (!ok) return;
    setBusy(resetBtn, true, 'Resetting…');
    try {
      const data = await api.reset(group.id, token);
      state.group = data.group;
      toast('Draw reset. Joining is open again.');
      rerender();
    } catch (err) {
      toast(err.message, 'error');
      setBusy(resetBtn, false);
    }
  });

  const deleteBtn = h('button', { type: 'button', class: 'btn btn-link text-danger w-100' }, icon('trash', 'me-1'), 'Delete group');
  deleteBtn.addEventListener('click', async () => {
    const ok = await inlineConfirm(deleteBtn, {
      question: 'Delete this group forever?',
      detail: 'This permanently deletes the group, all participants, wishlists, assignments and notes. All links stop working.',
      confirmText: 'Delete forever',
      danger: true,
      requireText: 'DELETE',
    });
    if (!ok) return;
    setBusy(deleteBtn, true, 'Deleting…');
    try {
      await api.deleteGroup(group.id, token);
      forgetGroup(group.id, 'admin');
      forgetGroup(group.id, 'participant');
      toast('Group deleted');
      navigate('/');
    } catch (err) {
      toast(err.message, 'error');
      setBusy(deleteBtn, false);
    }
  });

  return door('locked', pill('Careful', 'grey'), h('h3', { class: 'calendar-door__title', text: 'Reset or delete' }),
    h('p', { class: 'small', text: drawn ? 'Resetting clears the assignments and notes, and reopens joining.' : 'Resetting becomes available once names are drawn.' }),
    h('div', { class: 'd-grid gap-2' }, resetBtn, deleteBtn));
}

// ---------------------------------------------------------------------------
// View: 404
// ---------------------------------------------------------------------------
function notFoundView() {
  setTitle('Page not found');
  return errorPanel('Page not found', 'That page does not exist. If you followed a link, make sure it was copied completely.');
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------
(function boot() {
  const repoSlot = document.getElementById('footer-repo');
  if (repoSlot && REPO_URL) {
    repoSlot.append(h('a', { href: REPO_URL, target: '_blank', rel: 'noopener' }, 'Source code'), h('span', { class: 'mx-2', 'aria-hidden': 'true' }, '·'));
  }
  // The spinner is already on screen; the first view waits for the config so
  // email fields never flash in or out.
  loadConfig().then(render, render);
})();

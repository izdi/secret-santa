# Secret Santa — build spec

Style target: https://adventofpuzzles.io/ (Bootstrap 5 + Bootswatch "Sketchy" theme, Christmas palette, garland, snow).
Hosting: Cloudflare Workers (static assets binding for `public/`, Worker handles `/api/*`) + D1 (binding `DB`).
No accounts, no email, no third-party credentials. Everything works through capability links (unguessable tokens).

## Product logic

Roles:
- Organizer: creates a group, gets an **admin link** `/g/<groupId>/admin/<adminToken>` (shown ONCE, also stored in browser localStorage).
- Participant: joins through the **join link** `/g/<groupId>` (share link). After joining they get a **personal link** `/g/<groupId>/p/<participantToken>` to see their assignment later.

Flow:
1. Organizer creates group: name, optional budget text, optional exchange date, optional description/rules.
2. People open join link, enter name + optional wishlist (free text, max 1000 chars). Get personal link (stored in localStorage too). Can edit their own wishlist via personal link any time.
3. Organizer, from admin page, sees participants (can remove one), can set **exclusions** (pairs who must not draw each other, e.g. couples), then clicks **Draw names**. Draw requires ≥3 participants. Draw = random derangement honoring exclusions (reject-sample up to N tries, else report impossible). After draw the group is `drawn` and joining is closed.
4. Each participant opens personal link: sees who they are gifting + that person's wishlist. Organizer never sees assignments in the UI (admin API must NOT return assignments; only "drawn" status), to keep it secret even for the organizer. Exclusion sets are capped so the organizer cannot narrow the draw down (every participant keeps ≥2 possible giftees, at most ⌊n(n−1)/4⌋ pairs → otherwise 422), and the public/participant views expose `exclusionCount` so participants can see how constrained the draw was. Organizer can **reset draw** (clears assignments, reopens joining) and **delete group**.
5. Anonymous notes: a participant can send an anonymous message to their giftee ("your Secret Santa asks: ...") and the giftee sees messages from "Your Secret Santa"; giftee can reply back to their santa. Both sides anonymous. Max 500 chars, max 50 messages per thread.
6. Home page: hero + "Create a group" form + "My groups" (from localStorage) + how it works (3 steps) in calendar-door style cards.

## D1 schema (migrations/0001_init.sql, extended by 0002_participant_name_key.sql)

```sql
CREATE TABLE groups (
  id TEXT PRIMARY KEY,              -- 10-char base32-ish id, public
  name TEXT NOT NULL,
  budget TEXT,
  exchange_date TEXT,               -- ISO date YYYY-MM-DD or NULL
  description TEXT,
  admin_token_hash TEXT NOT NULL,   -- sha256 hex of admin token
  status TEXT NOT NULL DEFAULT 'open',  -- 'open' | 'drawn'
  created_at TEXT NOT NULL,
  drawn_at TEXT
);
CREATE TABLE participants (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  wishlist TEXT,
  token_hash TEXT NOT NULL,         -- sha256 hex of personal token
  giftee_id TEXT REFERENCES participants(id),   -- NULL until drawn
  created_at TEXT NOT NULL
);
CREATE INDEX idx_participants_group ON participants(group_id);
CREATE TABLE exclusions (
  group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  a_id TEXT NOT NULL,
  b_id TEXT NOT NULL,
  PRIMARY KEY (group_id, a_id, b_id)
);
CREATE TABLE messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  santa_id TEXT NOT NULL,           -- participant giving
  giftee_id TEXT NOT NULL,          -- participant receiving
  from_role TEXT NOT NULL,          -- 'santa' | 'giftee'
  body TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_messages_pair ON messages(group_id, santa_id, giftee_id);
```
Migration `0002` adds `participants.name_key TEXT` (NFKC + JS lower-case + collapsed whitespace, computed by the Worker) with `UNIQUE INDEX idx_participants_group_name (group_id, name_key)`, so name uniqueness is enforced by the database (concurrent joins) and case-folding is not limited to ASCII.

Tokens: 32 random bytes → base64url (43 chars). IDs: 12 random bytes → base64url, but group id use 10 chars of a-z0-9 (crypto random). Hash with SHA-256 via WebCrypto; compare hashes with constant-time compare.

## HTTP API (all JSON; errors `{ "error": "message" }` with 4xx/5xx)

Auth headers: admin endpoints use `Authorization: Bearer <adminToken>`; participant endpoints use `Authorization: Bearer <participantToken>`.

- `POST /api/groups` body `{name, budget?, exchangeDate?, description?}` → `201 {group:{id,name,budget,exchangeDate,description,status,createdAt}, adminToken}`. 429 when the per-IP rate limit is hit.
- `GET /api/groups/:id` (public, for join page) → `{group:{id,name,budget,exchangeDate,description,status,participantCount,exclusionCount}, participants:[{id,name}]}` (names only, no wishlists, no pairs)
- `POST /api/groups/:id/participants` body `{name, wishlist?}` → `201 {participant:{id,name,wishlist}, token}`. 409 if status != open. 409 if name already taken (case-insensitive, Unicode-aware, invisible format characters stripped). 409 if the draw happened while joining. 429 when the per-IP-per-group rate limit is hit. Max 100 participants. Name 1–40 chars.
- `GET /api/groups/:id/admin` (admin) → `{group, participants:[{id,name,wishlist,createdAt}], exclusions:[{aId,bId}]}` — NO giftee info.
- `PATCH /api/groups/:id` (admin) body any of `{name,budget,exchangeDate,description}` → `{group}`
- `DELETE /api/groups/:id/participants/:pid` (admin) → 204. 409 if drawn.
- `PUT /api/groups/:id/exclusions` (admin) body `{exclusions:[{aId,bId}]}` replaces set → `{exclusions}`. 409 if drawn. 422 if the set would leave someone with fewer than 2 possible giftees or exceeds ⌊n(n−1)/4⌋ pairs.
- `POST /api/groups/:id/draw` (admin) → `{group}` with status drawn. 409 if <3 participants, already drawn, or the participant set changed while drawing (the draw is written in one guarded transaction and never partially). 422 if exclusions make it impossible or over-constrain it.
- `POST /api/groups/:id/reset` (admin) → `{group}` status open, giftee_id cleared, messages deleted.
- `DELETE /api/groups/:id` (admin) → 204.
- `GET /api/groups/:id/me` (participant) → `{group:{id,name,budget,exchangeDate,description,status,drawnAt,exclusionCount}, me:{id,name,wishlist}, giftee: null | {id,name,wishlist}}`
- `PATCH /api/groups/:id/me` (participant) body `{wishlist?, name?}` → `{me}`
- `GET /api/groups/:id/me/messages` (participant) → `{toGiftee:[{id,fromRole,body,createdAt}], fromSanta:[{...}]}` — `toGiftee` = thread where I am santa; `fromSanta` = thread where I am giftee. Empty arrays if not drawn.
- `POST /api/groups/:id/me/messages` (participant) body `{thread:'giftee'|'santa', body}` → `201 {message}`. `thread:'giftee'` → I write to my giftee (from_role santa). `thread:'santa'` → I write to my santa (from_role giftee). 409 if not drawn.

Security rules: Cloudflare Rate Limiting bindings on the two unauthenticated writes (`CREATE_LIMITER` 5/min per IP, `JOIN_LIMITER` 20/min per IP per group; optional, no-op when unbound), nightly cron (`scheduled`) purges groups ~`RETENTION_DAYS` (90) after their exchange date / creation / draw, `public/_headers` sets CSP / Referrer-Policy: no-referrer / nosniff / frame-ancestors 'none' on static assets and the CDN tags carry SRI hashes, body size ≤ 16 KB, strict input validation, never leak tokens/hashes, never leak assignments to admin or to other participants, CORS not needed (same origin), `Cache-Control: no-store` on API. Escape all user content in the frontend (textContent, never innerHTML with user data).

## Frontend pages (single-page app in `public/`, routes handled client-side; Worker assets config uses SPA fallback)

- `/` home
- `/g/:id` join page (shows group info, participant names, join form; if drawn: "Draw is done — open your personal link")
- `/g/:id/p/:token` participant page (my info, wishlist editor, personal link copy, the reveal card with a "Open your envelope" flip/reveal animation, giftee wishlist, anonymous notes)
- `/g/:id/admin/:token` organizer page (share link + QR-less copy button, participants list with remove, exclusions editor, draw button, reset, delete, edit details)
- `/about` how it works + privacy note (no accounts, links are the key, data stored on Cloudflare D1)

Files: `public/index.html`, `public/style.css`, `public/app.js`, `public/garland.js`, `public/snow.js`, `public/favicon.svg`, `public/images/*` (own SVG art only — do NOT copy images from adventofpuzzles.io).

## Style guide (match adventofpuzzles.io)

- CDN: Bootstrap 5.3 bundle JS + Bootswatch Sketchy CSS (https://cdn.jsdelivr.net/npm/bootswatch@5.3.3/dist/sketchy/bootstrap.min.css), Google Fonts Neucha + Cabin Sketch (Sketchy already imports them), Bootstrap Icons CSS.
- Palette: primary red #b8242e (hover #a61c26), green #1f6f3f / #1f5c37 / #1b5c35, gold #d9a441 / #e6a825, body text #212529, page bg fallback #162544 (dark navy), content tint #f3f8fc, card border blue-grey #c3d8e8.
- Body: fixed full-viewport winter background (own CSS/SVG: deep blue night sky gradient #0b1d3a→#1e3a5f→#5b7fb3, snowy hills in white/light blue, a few stars). Snowfall JS (small white ❄/circles falling; respect prefers-reduced-motion).
- Top garland: 115px tall strip of fir branch (dark green) with hanging colored baubles (red/green/gold/blue SVG circles with highlight + cap), slight sway animation; baubles rotate on hover like the original (`.b-ball_bounce`). Use CSS/SVG only.
- Navbar: `.navbar` white 94% opacity, 2px border #1f5c37, brand red "Secret Santa" in Cabin Sketch, links green underlined; right side buttons: "Create a group" (btn-primary red), "About".
- Tagline under nav: white text with text-shadow.
- Main content in cards styled like `.calendar-door`: 14px radius, 2px border, red/green alternating gradients (`linear-gradient(145deg,#fff 0%,#fff6f6 100%)` border #c23039 / `#f1faf4` border #217342), hover lifts (margin -5px 0 5px) with gold border, gold "solved" state `#f3fcf6→#d8f3e1` border #d9a441 for drawn/done states, dashed locked style for not-yet-available items.
- Pills like `.calendar-door__day` (uppercase, 999px radius, small) for status badges ("OPEN", "DRAWN", "DAY 1" style).
- Footer: dark green gradient `#1b5432→#133d24`, 3px gold top border, centered light text, links hover gold #ffd97d.
- Page panels `.page-panel`: white 94%, 2px green border, 14px radius, shadow 0 8px 24px rgba(10,20,40,.25).
- Sketchy theme already gives hand-drawn wobbly borders to buttons/inputs; keep those.
- Mobile responsive (grid 1 col <576px).

## Mobile-first and minimal UX (hard requirements)

Most users will be on phones, opening a link someone sent them in a chat. Design for a 375px-wide screen first, then let it widen.

- One primary action per screen, as a full-width big button at the bottom of the card. Everything else is secondary (link-style or small outline button) or hidden behind a "More" disclosure.
- Screens and their single primary action:
  - Home: "Create a group" (form has ONLY group name required; budget/date/notes are a collapsed "Add details" disclosure). My groups list below.
  - Admin: before draw the primary action is "Share join link" (copies link + shows native share sheet via `navigator.share` when available); once ≥3 joined, primary becomes "Draw names". Participants list is plain and readable. Exclusions, edit details, reset, delete go under a "More options" disclosure.
  - Join: name field + "Join" button. Wishlist is optional and can be added later from the personal page. After joining, show the personal link with "Save my link" (copy / share) and a plain-language note: "Keep this link, it's the only way back in."
  - Participant: before draw: "You're in! Waiting for the organizer to draw names." + wishlist editor + save-link. After draw: one big "Open your envelope" button → reveal. Notes are below, clearly labeled "Ask your giftee anonymously" / "From your Secret Santa".
- Copy in plain human language, no jargon (no "token", "ID", "derangement", "admin"). Call roles "organizer" and "participant"; call the admin link "organizer link".
- Touch targets ≥ 44px, font-size ≥ 16px in inputs (prevents iOS zoom), no hover-only affordances (hover lifts are fine as decoration only).
- Garland and snow are reduced on small screens (shorter strip, fewer flakes) and never block taps.
- Navbar collapses to brand + one button on mobile; no hamburger menu needed.
- No `window.alert/confirm/prompt`. Confirmations are inline (button turns into "Really draw? Yes / No").
- Deep links must work when opened from a chat app (no reliance on localStorage for access; localStorage only powers "My groups").
- Loading and error states visible and short ("Couldn't load this group. The link may be wrong.").

## Email notifications and automatic draw (addendum)

Goal: people who leave an email get their personal link and the draw result by email; the organizer can schedule the draw instead of pressing the button. Everything stays optional and the app keeps working with email switched off.

### Platform
- Cloudflare Email Sending: `send_email` binding named `EMAIL` in wrangler.jsonc (`"send_email": [{ "name": "EMAIL" }]`). Worker API: `await env.EMAIL.send({ to, from, subject, text, html })`; errors throw with a `code` (`E_SENDER_DOMAIN_NOT_AVAILABLE`, `E_RECIPIENT_PLAN_RESTRICTED`, `E_DAILY_LIMIT_EXCEEDED`, ...). Never let an email failure fail the user's request: log and continue.
- Vars: `EMAIL_FROM` (e.g. `Secret Santa <santa@gosu.team>`), `PUBLIC_URL` (e.g. `https://gosu.team/secret-santa`, no trailing slash; used for links in emails sent from cron where there is no request).
- Email is **enabled** iff `env.EMAIL && env.EMAIL_FROM && env.PUBLIC_URL`. `GET /api/config` → `{ emailEnabled: boolean }`. Group payloads (public, me, admin) also carry `emailEnabled`.
- `src/email.js`: `emailEnabled(env)`, `sendMail(env, {to, subject, text, html})` (catches, logs `code`, returns boolean), and the templates below. Escape every user-provided string in HTML. Plain-text part always present. Short, friendly, no jargon. Footer line: "You get this because you joined <group> on Secret Santa. Links are private, do not forward them."

### Schema (migrations/0003_email_and_auto_draw.sql)
```sql
ALTER TABLE participants ADD COLUMN email TEXT;
ALTER TABLE participants ADD COLUMN email_token_hash TEXT;   -- hash of the link token sent by email after the draw
ALTER TABLE participants ADD COLUMN notified_at TEXT;
CREATE INDEX IF NOT EXISTS idx_participants_email_token ON participants(email_token_hash);
ALTER TABLE groups ADD COLUMN organizer_email TEXT;
ALTER TABLE groups ADD COLUMN draw_at TEXT;                   -- YYYY-MM-DD: draw automatically on this day (UTC), NULL = manual
```
Tokens stay hashed. The personal token is only known in plaintext at join time (emailed then, if an email was given). For the draw notification a **fresh** token is generated per participant, its hash stored in `email_token_hash`, and the plaintext put in the email link `/g/:id/p/:token`. Participant auth accepts a token matching either `token_hash` or `email_token_hash`. Reset clears `email_token_hash` and `notified_at`.

### API changes
- `GET /api/config` → `{ emailEnabled }`.
- `POST /api/groups` body adds `organizerEmail?` and `drawDate?` (YYYY-MM-DD, today or later, UTC). If organizerEmail and email enabled → send **organizer email**: subject "Your Secret Santa group is ready: <name>", with the organizer link (private) and the join link (to share). Response unchanged plus `group.drawDate`.
- `PATCH /api/groups/:id` (admin) accepts `organizerEmail` (string or null) and `drawDate` (date or null; must not be in the past when set; 409 if drawn).
- Admin view: `group.organizerEmail`, `group.drawDate`, each participant has `email` (organizer collected it) and `notifiedAt`.
- Public group (join page) and `me`: `group.drawDate` (so people see when the draw happens); `me.email`.
- `POST /api/groups/:id/participants` body adds `email?` (trimmed, lowercased, max 254, simple `x@y.z` check). If given and enabled → send **welcome email**: subject "You're in: <group>", with their personal link and, if `drawDate`, "Names will be drawn on <date>"; else "The organizer will draw names; we'll email you when it happens."
- `PATCH /api/groups/:id/me` accepts `email` (string or null).
- Draw (manual `POST /draw` and automatic): after a successful draw call `notifyDraw(env, group)` via `ctx.waitUntil` (pass `ctx` into the router): for each participant with an email → fresh token, store hash, send **draw email**: subject "Names are drawn: <group>", text "Open your envelope to see who you are gifting:" + link; set `notified_at`. If `organizer_email` → "Names are drawn for <group>. N of M people were emailed." Never reveal assignments in any email.
- `POST /reset` also clears `email_token_hash`, `notified_at`.
- Validation: `optionalEmail()` in validate.js; `optionalFutureDate()` for drawDate.

### Automatic draw (scheduled handler)
- Cron runs **hourly** (`"7 * * * *"`); the retention sweep stays in the same handler (cheap).
- `autoDraw(env)`: groups with `status='open' AND draw_at IS NOT NULL AND draw_at <= <today UTC YYYY-MM-DD>`. For each: load participants + exclusions; if < 3 participants → skip (will retry every hour until the organizer adds people or changes the date; organizer page explains this); run the same guarded draw as the manual route; if impossible because of exclusions → skip and, if organizer email, send once "We couldn't draw names for <group> because of the exclusions" (to avoid hourly spam: only when `draw_at` equals today and the current hour is the first run... simpler: send only if `drawn_at IS NULL` and store nothing extra; accept that it may repeat hourly? No: write the notice time into `drawn_at`? No. Add column? Keep it simple: on failure set `draw_at = NULL` (cancel the automatic draw) and email the organizer that the automatic draw was cancelled and why; the organizer page then shows manual mode.) On success → `notifyDraw`.
- Share the draw logic between the route and the cron (`performDraw(env, group, {ctx})`).

### Frontend
- Boot: fetch `/api/config` once (cache in a module variable; on failure assume `emailEnabled=false`). Email fields render only when enabled.
- Create form, inside "Add details": "Draw names automatically on" (date, optional, hint "Leave empty to press the button yourself") and "Your email" (optional, hint "We'll send you the organizer link and tell you when names are drawn").
- Join form: "Email" (optional) under the name, hint "Get your link and the draw result by email." Keep the form minimal: name, email, wishlist disclosure, Join.
- Participant page "You" card: email field next to the wishlist (saved by the same Save button; PATCH `/me` with both).
- Organizer page: header meta line "Draw: automatically on <date>" or "Draw: when you press the button". Primary card copy: with `drawDate` and <3 people: "Names will be drawn automatically on <date> once at least 3 people have joined."; with ≥3: "Names will be drawn automatically on <date>. You can also draw now." (Draw button stays). After draw: "N people were emailed their envelope." Participant rows: a small envelope icon with title "Will be emailed" when `email` is set. Edit details card: add the two fields.
- Join page header: "Names are drawn on <date>" when `drawDate`.
- All copy plain language; dates shown like "Wed, 24 December".

### Config and docs
- wrangler.jsonc: `send_email` binding, `vars.EMAIL_FROM`, `vars.PUBLIC_URL`, cron hourly. README: Email Sending needs the Workers Paid plan to email arbitrary addresses, and the sender domain onboarded under Compute > Email Service > Email Sending > Onboard Domain (Cloudflare adds the `cf-bounce` DNS records). Without the binding the app simply hides the email fields.
- Tests: validate.test.js gets cases for `optionalEmail` and `optionalFutureDate`; a unit test for the email templates (escaping, links).

### Update: email required
Once Email Sending works for any recipient, email is **required** when `emailEnabled`: `POST /api/groups` needs `organizerEmail` (400 "Please add your email so we can send you the organizer link"), `POST participants` needs `email` (400 "Please add your email so we can tell you who you got"); `PATCH /me` and `PATCH /groups/:id` refuse clearing an existing address. People who joined before keep working without one. With email disabled everything stays optional and hidden.

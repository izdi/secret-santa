# 🎁 Secret Santa

A tiny, account-free Secret Santa organizer. Create a group, share one link,
everyone joins and adds a wishlist, the organizer draws names, and each person
opens their own envelope. The organizer never gets to see who drew whom.

Styled after the lovely [Advent of Puzzles](https://adventofpuzzles.io/) look
(Bootswatch Sketchy, garland, snow), hosted on Cloudflare Workers with D1 for
persistence.

## Features

- **No accounts.** Links are the keys: an admin link for the organizer, a join
  link for the group, a personal link for every participant.
- **Persistent.** Groups, participants, wishlists, draws and notes live in
  Cloudflare D1, so people can come back any time.
- **Fair draws.** Random derangement (nobody draws themselves) that honours
  exclusions (couples, roommates, last year's pairs). Needs at least 3 people.
- **Secret from the organizer too.** The organizer API never returns assignments,
  and exclusions are capped (everyone keeps at least two possible giftees, at
  most half of all pairs) so they cannot be used to narrow the draw down.
  Participants can see how many exclusion pairs were set.
- **Safe under concurrency.** Joins, draws and name uniqueness are guarded in
  the database, so a join racing a draw or two organizers drawing at once cannot
  leave someone without a santa.
- **Anonymous notes.** Santa and giftee can exchange messages without knowing
  who the other is.
- **Reset / delete.** Organizer can redo the draw or remove the group entirely.
- **Email notifications.** Everyone leaves an address and gets their personal
  link right away and their envelope link after the draw; the organizer can
  schedule the draw for a day instead of pressing the button. When email sending
  is not configured, the email fields disappear and the app works link-only.
- **Mobile first.** One primary action per screen, 44px touch targets, inline
  confirmations, native share sheet for links.

## Stack

- Cloudflare Workers (API under `/api/*`) + static assets (`public/`)
- Cloudflare D1 (SQLite) via `migrations/`
- Plain HTML/CSS/JS front end, Bootstrap 5 + Bootswatch Sketchy from CDN
- No build step

## Run locally

```bash
npm install
npx wrangler d1 migrations apply secret-santa --local
npm run dev            # http://localhost:8787/secret-santa/
npm test               # draw algorithm, validation and email template tests
```

Locally, outgoing emails are written to files under `.wrangler/tmp/` and listed
in the dev log. To make the links in them point at your dev server, create a
git-ignored `.dev.vars` with `PUBLIC_URL=http://localhost:8787/secret-santa`.

## Where it lives

The Worker is mounted under a path on a shared domain
(`routes` + `vars.BASE_PATH` in `wrangler.jsonc`, e.g. `gosu.team/secret-santa`).
The Worker strips the prefix itself and rewrites the page's `<base href>`, so the
front end needs no build step for it. Remove `routes`/`BASE_PATH` (and set
`workers_dev: true`) to serve it at the root of a `*.workers.dev` subdomain instead.

## Deploy to Cloudflare

```bash
npx wrangler login
npx wrangler d1 create secret-santa
# put the printed database_id into wrangler.jsonc (or into a git-ignored copy,
# e.g. wrangler.local.jsonc, and add `-c wrangler.local.jsonc` to the commands below)
npx wrangler d1 migrations apply secret-santa --remote
npx wrangler deploy
```

`wrangler.jsonc` also declares two [Rate Limiting](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/)
bindings (group creation 5/min per IP, joins 20/min per IP per group) and an
hourly cron trigger that runs scheduled draws and deletes groups about
`RETENTION_DAYS` (default 90) days after their exchange date (or creation/draw
when no date is set). Static
assets get a Content-Security-Policy and `Referrer-Policy: no-referrer` via
`public/_headers`; the CDN `<link>`/`<script>` tags carry SRI hashes.

The repo ships `wrangler.jsonc` with a placeholder `database_id` on purpose so
no account-specific values are committed.

## Email notifications

When configured, email is required for the organizer and for participants (it is how they get their links back), and it uses [Cloudflare Email Sending](https://developers.cloudflare.com/email-service/email-sending/)
(the `send_email` binding `EMAIL` in `wrangler.jsonc`, plus `vars.EMAIL_FROM`
and `vars.PUBLIC_URL`). When enabled, people who leave an address get their
personal link right after joining and a fresh link when names are drawn; the
organizer gets the organizer link and a "names are drawn" note (never the
assignments). The organizer can also pick a day on which names are drawn
automatically (hourly cron, UTC); groups with fewer than 3 people wait, and
exclusions that make the draw impossible switch the group back to manual and
tell the organizer.

To turn it on: Email Sending needs the Workers Paid plan to send to arbitrary
addresses, and the sender domain of `EMAIL_FROM` must be onboarded, either with
`npx wrangler email sending enable <domain>` or under
**Compute > Email Service > Email Sending > Onboard Domain** (Cloudflare adds
the `cf-bounce` DNS records). Without the binding (or the vars) the API reports
`emailEnabled: false` and the app simply hides the email fields. Locally,
`wrangler dev` writes outgoing emails to files instead of sending them.

## API

See [`docs/SPEC.md`](docs/SPEC.md) for the full contract, data model and
style guide.

## Privacy

Only what you type is stored: group name, budget, date, description,
participant names, wishlists and notes, plus email addresses (used only for the
link and draw emails). Tokens are stored hashed.
No analytics, no third-party calls at runtime besides the CDN for CSS/fonts.
Deleting a group removes everything; groups are purged automatically about 90
days after the exchange date.

## License

MIT

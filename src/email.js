// Email notifications (Cloudflare Email Sending, `send_email` binding `EMAIL`).
//
// Everything here is optional: when the binding or the vars are missing the app
// simply runs without email. Sending never throws into a request: `sendMail`
// catches, logs the error code and returns false.
//
// Templates are pure functions ({subject, text, html}) so they can be unit
// tested in Node. Every user-provided string is escaped before it goes into
// HTML. No email ever contains an assignment (who gifts whom).

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

/** Email is on iff the binding and both vars are present. */
export function emailEnabled(env) {
  return Boolean(env && env.EMAIL && typeof env.EMAIL.send === 'function' && env.EMAIL_FROM && env.PUBLIC_URL);
}

/** Public base URL for links in emails (no trailing slash). */
export function publicUrl(env) {
  return String(env.PUBLIC_URL || '').replace(/\/+$/, '');
}

/**
 * Send one email. Returns true on success, false on any failure (logged with
 * the platform error code, e.g. E_SENDER_DOMAIN_NOT_AVAILABLE). Never throws.
 */
export async function sendMail(env, { to, subject, text, html }) {
  if (!emailEnabled(env) || !to) return false;
  try {
    await env.EMAIL.send({ to, from: env.EMAIL_FROM, subject, text, html });
    return true;
  } catch (e) {
    const code = e?.code || e?.name || 'E_UNKNOWN';
    console.error(`Email "${subject}" to ${maskEmail(to)} failed: ${code}${e?.message ? ` (${e.message})` : ''}`);
    return false;
  }
}

/** a***@example.com, for logs. */
export function maskEmail(address) {
  const s = String(address || '');
  const at = s.indexOf('@');
  if (at <= 0) return '***';
  return `${s[0]}***${s.slice(at)}`;
}

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** "Wed, 24 December 2026" from "2026-12-24" (no locale/time zone dependence). */
export function formatDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  if (!m) return String(iso || '');
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return `${DAYS[d.getUTCDay()]}, ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

// ---------- links ----------

export function joinLink(base, groupId) {
  return `${base}/g/${encodeURIComponent(groupId)}`;
}

export function personalLink(base, groupId, token) {
  return `${base}/g/${encodeURIComponent(groupId)}/p/${encodeURIComponent(token)}`;
}

export function organizerLink(base, groupId, adminToken) {
  return `${base}/g/${encodeURIComponent(groupId)}/admin/${encodeURIComponent(adminToken)}`;
}

export function giftLink(base, groupId, giftToken) {
  return `${base}/g/${encodeURIComponent(groupId)}/gift/${encodeURIComponent(giftToken)}`;
}

// ---------- layout ----------

function footerText(groupName) {
  return `You get this because you joined ${groupName} on Secret Santa. Links are private, do not forward them.`;
}

/**
 * paragraphs: array of strings (plain text, escaped here) or
 * {link: url, label} objects rendered as a button in HTML and as the bare URL in text.
 */
function render({ subject, title, paragraphs, groupName }) {
  const textLines = [];
  const htmlParts = [];
  for (const p of paragraphs) {
    if (typeof p === 'string') {
      textLines.push(p);
      htmlParts.push(`<p style="margin:0 0 16px;font-size:16px;line-height:1.5;color:#212529">${escapeHtml(p)}</p>`);
    } else if (p && p.link) {
      textLines.push(p.link);
      const url = escapeHtml(p.link);
      htmlParts.push(
        `<p style="margin:0 0 8px"><a href="${url}" style="display:inline-block;padding:12px 20px;border-radius:10px;background:#b8242e;color:#ffffff;font-weight:bold;text-decoration:none;font-size:16px">${escapeHtml(p.label || 'Open')}</a></p>` +
          `<p style="margin:0 0 16px;font-size:13px;line-height:1.5;color:#555;word-break:break-all"><a href="${url}" style="color:#1f6f3f">${url}</a></p>`,
      );
    }
  }
  const footer = footerText(groupName);
  const text = `${title}\n\n${textLines.join('\n\n')}\n\n--\n${footer}\n`;
  const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:24px 12px;background:#f3f8fc;font-family:Georgia,'Times New Roman',serif">
<div style="max-width:520px;margin:0 auto;background:#ffffff;border:2px solid #1f5c37;border-radius:14px;padding:24px">
<h1 style="margin:0 0 16px;font-size:22px;line-height:1.3;color:#b8242e">${escapeHtml(title)}</h1>
${htmlParts.join('\n')}
<hr style="border:0;border-top:1px solid #c3d8e8;margin:20px 0">
<p style="margin:0;font-size:12px;line-height:1.5;color:#666">${escapeHtml(footer)}</p>
</div>
</body></html>
`;
  return { subject, text, html };
}

// ---------- templates ----------

/** To the organizer right after the group is created. Contains the organizer link (private). */
export function organizerEmail({ base, group, adminToken }) {
  const paragraphs = [
    `Hi! Your Secret Santa group "${group.name}" is ready.`,
    'This is your organizer link. Keep it private, it is the only way to manage the group:',
    { link: organizerLink(base, group.id, adminToken), label: 'Open organizer page' },
    'Share this join link with everyone who takes part:',
    { link: joinLink(base, group.id), label: 'Join link to share' },
  ];
  if (group.draw_at) {
    paragraphs.push(`Names will be drawn automatically on ${formatDate(group.draw_at)} once at least 3 people have joined. You can also press the button yourself any time.`);
  } else {
    paragraphs.push('Once at least 3 people have joined, press "Draw names" on your organizer page.');
  }
  return render({
    subject: `Your Secret Santa group is ready: ${group.name}`,
    title: 'Your group is ready',
    paragraphs,
    groupName: group.name,
  });
}

/** To a participant right after joining. Contains their personal link. */
export function welcomeEmail({ base, group, participant, token }) {
  const paragraphs = [
    `Hi ${participant.name}, you joined "${group.name}".`,
    'This is your personal link. Keep it, it is the only way back in:',
    { link: personalLink(base, group.id, token), label: 'Open my page' },
    group.draw_at
      ? `Names will be drawn on ${formatDate(group.draw_at)}. We will email you when it happens.`
      : 'The organizer will draw names; we will email you when it happens.',
  ];
  return render({
    subject: `You're in: ${group.name}`,
    title: "You're in!",
    paragraphs,
    groupName: group.name,
  });
}

/** To a participant after the draw. Contains a fresh personal link, never the assignment. */
export function drawEmail({ base, group, participant, token }) {
  return render({
    subject: `Names are drawn: ${group.name}`,
    title: 'Names are drawn',
    paragraphs: [
      `Hi ${participant.name}, the names for "${group.name}" have been drawn.`,
      'Open your envelope to see who you are gifting:',
      { link: personalLink(base, group.id, token), label: 'Open my envelope' },
    ],
    groupName: group.name,
  });
}

/** To the organizer after the draw: a count, nothing about who drew whom. */
export function drawSummaryEmail({ group, emailed, total }) {
  return render({
    subject: `Names are drawn: ${group.name}`,
    title: 'Names are drawn',
    paragraphs: [
      `Names are drawn for "${group.name}". ${emailed} of ${total} people were emailed.`,
      emailed < total
        ? 'The others did not leave an email; they can open their personal link to see their giftee.'
        : 'Everyone can now open their envelope from their personal link.',
    ],
    groupName: group.name,
  });
}

/** To the organizer when the scheduled draw had to be cancelled. */
export function autoDrawCancelledEmail({ group, reason }) {
  return render({
    subject: `We couldn't draw names for ${group.name}`,
    title: "We couldn't draw names",
    paragraphs: [
      `The automatic draw for "${group.name}" did not work because of the exclusions${reason ? `: ${reason}` : '.'}`,
      'The automatic draw has been switched off. Open your organizer page, adjust the exclusions (or invite more people) and press "Draw names" yourself.',
    ],
    groupName: group.name,
  });
}

/** To a giftee when their Secret Santa sends them a wrapped gift. Never reveals who Santa is. */
export function giftEmail({ base, group, giftee, giftToken, title }) {
  const url = giftLink(base, group.id, giftToken);
  const paragraphs = [
    `Hi ${giftee.name}! Your Secret Santa in "${group.name}" just wrapped a special gift for you.`,
  ];
  if (title) {
    paragraphs.push(`Gift tag: "${title}"`);
  }
  paragraphs.push(
    'Open the link below to untie the ribbon and unwrap your gift box:',
    { link: url, label: 'Unwrap my gift' },
  );
  return render({
    subject: `Your Secret Santa sent you a gift: ${group.name}`,
    title: 'You have a gift!',
    paragraphs,
    groupName: group.name,
  });
}

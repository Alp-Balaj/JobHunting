// iCalendar (RFC 5545) feed of the desk's interviews and follow-ups. One all-day event per interview and per follow-up,
// with stable UIDs, so a calendar that subscribes updates them in place. Served by dashboard/server.mjs at /calendar.ics.
import { appHealth } from './applications.mjs';
import { todayStr } from './common.mjs';

const CRLF = '\r\n';
const dayOf = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : (v ? String(v).slice(0, 10) : null));
const compact = (d) => d.replace(/-/g, '');
const nextDay = (d) => new Date(Date.parse(d) + 86400000).toISOString().slice(0, 10);
// Backslash first, so the escapes added after it are not escaped again.
const escText = (s) => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r\n|\r|\n/g, '\\n');

/** Fold a content line at 75 octets: a continuation starts with one space, and never splits a UTF-8 character. */
function fold(line) {
  const out = [];
  let cur = '';
  let len = 0;
  for (const ch of line) {
    const n = Buffer.byteLength(ch, 'utf8');
    if (len + n > 75) { out.push(cur); cur = ' '; len = 1; }
    cur += ch;
    len += n;
  }
  out.push(cur);
  return out.join(CRLF);
}

function eventLines(uid, stamp, day, summary, description) {
  return [
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `DTSTAMP:${stamp}`,
    `DTSTART;VALUE=DATE:${compact(day)}`,
    `DTEND;VALUE=DATE:${compact(nextDay(day))}`,
    `SUMMARY:${escText(summary)}`,
    `DESCRIPTION:${escText(description)}`,
    'TRANSP:TRANSPARENT',
    'END:VEVENT',
  ];
}

/**
 * The calendar for `apps` as of `today`: every application with an interview date (past ones too), and every
 * sent application with a follow-up date. `host` only labels the calendar.
 */
export function buildIcs(apps, { today = todayStr(), host = '' } = {}) {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  const events = [];
  for (const a of apps) {
    const company = a.company || a.slug;
    const desc = `Status: ${a.status ?? 'none'}${a.note ? `\n${a.note}` : ''}`;
    const iv = dayOf(a.interview);
    if (iv) events.push({ day: iv, uid: `${a.slug}-interview@desk`, summary: `Interview: ${company}${a.title ? ` — ${a.title}` : ''}`, desc });
    const h = appHealth(a, today);
    if (a.status === 'applied' && h.followUp) events.push({ day: h.followUp, uid: `${a.slug}-followup@desk`, summary: `Follow up: ${company}`, desc });
  }
  events.sort((x, y) => x.day.localeCompare(y.day) || x.uid.localeCompare(y.uid));

  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//JobHunting//desk//EN', 'CALSCALE:GREGORIAN', 'X-WR-CALNAME:Job hunt'];
  if (host) lines.push(`X-WR-CALDESC:Interviews and follow-ups from ${escText(host)}`);
  for (const e of events) lines.push(...eventLines(e.uid, stamp, e.day, e.summary, e.desc));
  lines.push('END:VCALENDAR');
  return lines.map(fold).join(CRLF) + CRLF;
}

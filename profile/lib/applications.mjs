// applications.yml: one entry per application tailor.mjs recorded, with the CV it goes out with and the
// skills it committed to learning. targets.json is the same data in the shape brian-brennt shows ("Before the interview").
import { readFileSync, writeFileSync, existsSync, copyFileSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import * as yaml from 'js-yaml';
import { ROOT, loadSkills, repoPath, todayStr } from './common.mjs';
import { hasPack, tierIdFor } from './packs.mjs';
import { publishFeed } from './brennt.mjs';

const FILE = path.join(ROOT, 'applications.yml');
// The tracker pipeline, in order. saved: CV made, not sent. applied: sent. screening/technical/final: interview rounds.
// offer: one is on the table. accepted/declined: how an offer ended. rejected/ghosted/withdrawn: it ended without one.
export const STATUSES = ['saved', 'applied', 'screening', 'technical', 'final', 'offer', 'accepted', 'declined', 'rejected', 'ghosted', 'withdrawn'];
export const CLOSED_STATUSES = ['accepted', 'declined', 'rejected', 'ghosted', 'withdrawn']; // nothing more will happen
export const INTERVIEW_STATUSES = ['screening', 'technical', 'final'];
export const STALE_DAYS = 21;       // an applied application with no change for this long is stale
export const DRAFT_STALE_DAYS = 14; // a saved one that was never sent
export const FOLLOW_UP_DAYS = 7;    // default follow-up: this many days after applying
export const FOLLOW_UP_NONE = 'none'; // followUp value: dismissed. Suppresses the applied + FOLLOW_UP_DAYS default.
// No reply this many days after applying: the desk suggests marking it ghosted. Env GHOST_DAYS, default 21.
export const GHOST_DAYS = Number(process.env.GHOST_DAYS) || 21;
export const HISTORY_MAX = 100;     // status changes kept per application (newest)
export const LOG_MAX = 200;         // activity log entries kept per application (newest)
export const CONTACTS_MAX = 20;
const LIVE_STATES = ['applied', 'saved'];
const LEGACY_STATUS = { drafted: 'saved', sent: 'applied', interview: 'screening' };
const BUCKET_RANK = { overdue: 0, today: 1, week: 2 };
export const CHANNELS = ['linkedin', 'email', 'referral', 'company-site', 'other'];

/** Archived by hand, or closed (accepted, declined, rejected, ghosted, withdrawn): out of the working list, deletable. */
export const isArchived = (a) => a.archived === true || CLOSED_STATUSES.includes(a.status);

/** A status as it is today: old values (drafted, sent, interview) map to the new ones; anything else passes through. */
export const normalizeStatus = (s) => LEGACY_STATUS[s] ?? s;

const stamp = () => new Date().toISOString();

/**
 * Set a status, append it to `history` (once: setting the status it already has adds nothing) and stamp `updated`;
 * `applied` also stamps `sent` the first time. `opts.note` rides on the history entry; `opts.rejectionReason` is kept
 * while the status is rejected and dropped when it moves elsewhere. Keeps every other field.
 */
export function touchStatus(a, status, opts = {}) {
  const prev = a.status;
  a.status = status;
  a.updated = todayStr();
  if (status === 'applied' && !a.sent) a.sent = todayStr();
  if (!Array.isArray(a.history)) a.history = [];
  if (prev !== status || !a.history.length || a.history[a.history.length - 1].status !== status) {
    const e = { status, at: stamp() };
    if (opts.note) e.note = String(opts.note).slice(0, 300);
    a.history.push(e);
    if (a.history.length > HISTORY_MAX) a.history = a.history.slice(-HISTORY_MAX);
  }
  if (status === 'rejected') { if (opts.rejectionReason) a.rejectionReason = String(opts.rejectionReason).slice(0, 300); }
  else delete a.rejectionReason;
  return a;
}

/** Append one non-status entry to `history` (oldest first), e.g. {event: 'followed-up', note}. Mutates; does not save. */
export function logHistory(a, entry, day = todayStr()) {
  const row = Object.fromEntries(Object.entries({ ...entry, at: day }).filter(([, v]) => v !== undefined));
  if (!Array.isArray(a.history)) a.history = [];
  a.history.push(row);
  return a;
}

/** What happened to an application, oldest first, each with a `date` (YYYY-MM-DD, from `at`). */
export function historyOf(a) {
  return (Array.isArray(a.history) ? a.history : []).map((h) => ({ ...h, date: dayOf(h.at ?? h.date) }));
}

/** Setting an interview date moves a saved/applied application to screening; later stages stay where they are. */
export function noteInterview(a) {
  if (a.status === 'saved' || a.status === 'applied') touchStatus(a, 'screening');
  else a.updated = todayStr();
  return a;
}

/**
 * Bring one application to the current model, in place: old status values mapped, `history` back-filled from
 * created / sent / updated when it has none (saved at created, applied at sent, the current status at updated).
 * Returns true when it changed anything. Idempotent: a migrated application is left alone.
 */
export function migrateApplication(a) {
  let changed = false;
  const status = normalizeStatus(a.status);
  if (status !== a.status) { a.status = status; changed = true; }
  if (Array.isArray(a.history)) {
    for (const h of a.history) { const s = normalizeStatus(h.status); if (s !== h.status) { h.status = s; changed = true; } }
    if (a.history.length) return changed;
  }
  const created = dayOf(a.created), sent = dayOf(a.sent), updated = dayOf(a.updated);
  const h = [];
  const add = (s, at) => { if (!at) at = h.length ? h[h.length - 1].at : null; if (at && h.length && at < h[h.length - 1].at) at = h[h.length - 1].at; if (at !== null && (!h.length || h[h.length - 1].status !== s)) h.push({ status: s, at }); };
  add('saved', created ?? sent ?? updated);
  if (a.status !== 'saved') {
    if (sent && a.status !== 'applied') add('applied', sent);
    add(a.status, a.status === 'applied' ? (sent ?? updated) : (updated ?? sent));
  }
  if (!h.length) h.push({ status: a.status, at: todayStr() });
  a.history = h; changed = true;
  return changed;
}

const dayOf = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : (v ? String(v).slice(0, 10) : null));
const list = (x) => (Array.isArray(x) ? x : []);
const bad = (msg) => Object.assign(new Error(msg), { code: 400 });
const trimCap = (v, max) => (v === undefined || v === null ? '' : String(v).trim().slice(0, max));

/** The latest day anything happened to an application (YYYY-MM-DD), or '' when nothing is recorded. */
export function lastActivity(a) {
  const days = [a.updated, a.sent, a.created, ...list(a.log).map((x) => x?.at), ...list(a.history).map((x) => x?.at)].map(dayOf).filter(Boolean);
  return days.sort().at(-1) ?? '';
}

/** Validate and tidy a contacts list from the page. Throws 400 on bad input; contacts with every field empty are dropped. */
export function cleanContacts(input) {
  if (!Array.isArray(input)) throw bad('contacts is a list');
  const out = [];
  for (const c of input) {
    if (!c || typeof c !== 'object' || Array.isArray(c)) throw bad('each contact is an object with name, role, email and link');
    const r = { name: trimCap(c.name, 120), role: trimCap(c.role, 120), email: trimCap(c.email, 200), link: trimCap(c.link, 500) };
    if (!r.name && !r.role && !r.email && !r.link) continue;
    if (r.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(r.email)) throw bad(`not an email: ${r.email}`);
    if (r.link && !/^https?:\/\/\S+$/i.test(r.link)) throw bad('a contact link must start with http:// or https://');
    out.push(r);
  }
  if (out.length > CONTACTS_MAX) throw bad(`at most ${CONTACTS_MAX} contacts`);
  return out;
}

/** Validate and tidy a salary from the page. Returns null when nothing is set (the caller deletes the key). Throws 400 on bad input. */
export function cleanSalary(input) {
  if (input === null) return null;
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw bad('salary is an object');
  const num = (v, label) => {
    if (v === undefined || v === null || (typeof v === 'string' && !v.trim())) return null;
    const n = typeof v === 'number' ? v : Number(String(v).trim());
    if (!Number.isFinite(n) || n < 0) throw bad(`salary ${label} is a number, zero or more`);
    return n;
  };
  const min = num(input.min, 'min'); const max = num(input.max, 'max');
  if (min !== null && max !== null && min > max) throw bad('salary min is above max');
  const r = { min, max, currency: trimCap(input.currency, 8), text: trimCap(input.text, 200) };
  const out = Object.fromEntries(Object.entries(r).filter(([, v]) => v !== null && v !== ''));
  return Object.keys(out).length ? out : null;
}

/** Append an activity log entry (text 1..1000 characters, trimmed); the oldest go past LOG_MAX. */
export function addLog(a, text) {
  const t = String(text ?? '').trim();
  if (t.length < 1 || t.length > 1000) throw bad('a log entry is 1 to 1000 characters');
  a.log = [...list(a.log), { at: new Date().toISOString(), text: t }].slice(-LOG_MAX);
  return a;
}

/** Remove a log entry by its index, or by its `at` timestamp. Throws 404 when nothing matches. */
export function removeLog(a, key) {
  if (typeof key !== 'number' && typeof key !== 'string') throw bad('removeLog is an index or a timestamp');
  const before = list(a.log);
  const after = typeof key === 'number' ? before.filter((_, i) => i !== key) : before.filter((x) => x?.at !== key);
  if (after.length === before.length) throw Object.assign(new Error('no such log entry'), { code: 404 });
  a.log = after;
  return a;
}
const daysBetween = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000);
const addDays = (day, n) => new Date(Date.parse(day) + n * 86400000).toISOString().slice(0, 10);
const sentDayOf = (a) => dayOf(a.sent) ?? dayOf(a.updated) ?? dayOf(a.created);

/** Set (YYYY-MM-DD) or clear (null) the interview date, and log it. Does not change status or `updated`. */
export function setInterview(a, day) {
  const d = dayOf(day);
  if (d) { a.interview = d; logHistory(a, { event: 'interview-set', note: d }); }
  else { delete a.interview; logHistory(a, { event: 'interview-cleared' }); }
  return a;
}

/** Set (YYYY-MM-DD) or dismiss (null / 'none') the follow-up, and log it. Dismissed stores FOLLOW_UP_NONE and stamps `updated`. */
export function setFollowUp(a, day) {
  const d = day === FOLLOW_UP_NONE ? null : dayOf(day);
  if (d) { a.followUp = d; logHistory(a, { event: 'follow-up-set', note: d }); }
  else { a.followUp = FOLLOW_UP_NONE; a.updated = todayStr(); logHistory(a, { event: 'follow-up-cleared' }); }
  return a;
}

/** Chased today: the next follow-up is `next` (YYYY-MM-DD) or a week from today. Stamps `updated`, so staleness resets. */
export function markFollowedUp(a, { next, note } = {}) {
  const day = todayStr();
  const to = dayOf(next) ?? addDays(day, FOLLOW_UP_DAYS);
  a.followUp = to;
  a.updated = day;
  logHistory(a, { event: 'followed-up', note: note || `next follow-up ${to}` }, day);
  return a;
}

/** A real calendar day as YYYY-MM-DD (2026-02-30 and 2026-13-01 are not). */
export function isDay(s) {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;
}

/**
 * How an interview ended: offer | rejected | ghosted go through touchStatus. next-round needs `date` (the next
 * round's day): it becomes the interview date, the status stays in the interview stages (a saved/applied one moves to
 * screening), and the round is logged.
 */
export function recordOutcome(a, outcome, { date, note } = {}) {
  if (outcome === 'next-round') {
    const d = dayOf(date);
    if (!d || !/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(Date.parse(d))) throw new Error('next-round needs the date of the next round (YYYY-MM-DD)');
    if (!INTERVIEW_STATUSES.includes(a.status)) touchStatus(a, 'screening');
    a.interview = d;
    logHistory(a, { event: 'next-round', note: note ? `${d}: ${note}` : d });
    a.updated = todayStr();
    return a;
  }
  if (!['offer', 'rejected', 'ghosted'].includes(outcome)) throw new Error('outcome must be offer, rejected, ghosted or next-round');
  return touchStatus(a, outcome, { note });
}

/**
 * Follow-up, staleness, ghosting and outcome of one application as of `today`. Dates are YYYY-MM-DD strings.
 * followUp: the explicit `followUp` if set; 'none' (dismissed) gives none; a missing one gives applied + FOLLOW_UP_DAYS for an applied application.
 * stale: saved or applied, with no change for STALE_DAYS (DRAFT_STALE_DAYS when saved). Never once it is further along or closed.
 * ghostSuggested: applied, and GHOST_DAYS or more since it was sent (daysSinceSent: from sent, else updated/created).
 * outcomeDue: in an interview stage and the interview date has passed (outcomeDays: days since that date).
 */
export function appHealth(a, today = todayStr()) {
  const status = a.status;
  const dismissed = a.followUp === FOLLOW_UP_NONE;
  const explicit = dayOf(a.followUp);
  // A saved application is a posting Alp means to apply to: nothing to chase.
  const followUp = dismissed || status === 'saved' ? null : (explicit ?? (status === 'applied' && dayOf(a.sent) ? addDays(dayOf(a.sent), FOLLOW_UP_DAYS) : null));
  const followUpDue = Boolean(followUp && status === 'applied' && followUp <= today);
  const ref = dayOf(a.updated) ?? dayOf(a.sent) ?? dayOf(a.created);
  const daysSince = ref ? daysBetween(ref, today) : null;
  const limit = status === 'saved' ? DRAFT_STALE_DAYS : STALE_DAYS;
  const stale = LIVE_STATES.includes(status) && daysSince !== null && daysSince >= limit;
  const sentDay = sentDayOf(a);
  const daysSinceSent = sentDay ? daysBetween(sentDay, today) : null;
  const ghostSuggested = status === 'applied' && daysSinceSent !== null && daysSinceSent >= GHOST_DAYS;
  const iv = dayOf(a.interview);
  const outcomeDue = INTERVIEW_STATUSES.includes(status) && Boolean(iv) && iv < today;
  const outcomeDays = iv ? daysBetween(iv, today) : null;
  const flags = [];
  if (followUpDue) flags.push('follow up due');
  if (stale) flags.push(`stale: no change in ${daysSince} days`);
  if (ghostSuggested) flags.push('ghosted?');
  if (outcomeDue) flags.push('interview outcome needed');
  if (cvOf(a) === null && !a.origin) flags.push('no CV');
  return { followUp, dismissed, followUpDue, stale, daysSince, daysSinceSent, ghostSuggested, outcomeDue, outcomeDays, flags };
}

// Tracking parameters name the click that led to a posting, not the posting itself.
const TRACKING_PARAM = /^(utm_[a-z0-9_]*|fbclid|gclid|mc_cid|mc_eid|igshid|ref|ref_src)$/i;
/**
 * The key two application/posting URLs are compared by. Scheme and host lowercased (URL does that), fragment,
 * trailing slashes and tracking params dropped, query sorted. Comparison only: stored URLs are not rewritten.
 * Never throws: a URL that does not parse is compared as its trimmed text.
 */
export function postingKey(url) {
  const raw = String(url ?? '').trim();
  try {
    const u = new URL(raw);
    for (const k of [...u.searchParams.keys()]) if (TRACKING_PARAM.test(k)) u.searchParams.delete(k);
    u.searchParams.sort();
    const qs = u.searchParams.toString();
    return `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, '')}${qs ? `?${qs}` : ''}`;
  } catch {
    return raw;
  }
}

/**
 * What needs doing on the open applications as of `today`: follow-ups and interviews due within a week, interview
 * outcomes to record, and sent applications to mark ghosted. Overdue first, then today, then this week; by date within.
 */
export function buildAgenda(apps, today = todayStr()) {
  const near = (d) => (d < today ? 'overdue' : d === today ? 'today' : d <= addDays(today, 7) ? 'week' : null);
  const items = [];
  for (const a of apps) {
    if (a.status === 'offer' || CLOSED_STATUSES.includes(a.status)) continue;
    const h = appHealth(a, today);
    const base = { slug: a.slug, company: a.company, title: a.title };
    const iv = dayOf(a.interview);
    if (a.status === 'applied' && h.followUp) {
      const bucket = near(h.followUp);
      if (bucket) items.push({ ...base, kind: 'follow-up', date: h.followUp, bucket });
    }
    if (INTERVIEW_STATUSES.includes(a.status) && iv && iv >= today) {
      const bucket = near(iv);
      if (bucket) items.push({ ...base, kind: 'interview', date: iv, bucket });
    }
    if (h.outcomeDue) items.push({ ...base, kind: 'outcome', date: iv, bucket: 'overdue' });
    if (h.ghostSuggested) items.push({ ...base, kind: 'ghost', date: addDays(sentDayOf(a), GHOST_DAYS), bucket: 'overdue' });
  }
  return items.sort((x, y) => BUCKET_RANK[x.bucket] - BUCKET_RANK[y.bucket] || (x.date < y.date ? -1 : x.date > y.date ? 1 : 0));
}

const EXTRA_KEYS = ['origin', 'channel', 'salary', 'terms', 'contact', 'followUp', 'updated'];
/** The user-entered fields present on an application (none of the tailoring ones), for a record that is rewritten. */
export function extrasOf(a) {
  const out = {};
  for (const k of EXTRA_KEYS) if (a?.[k] !== undefined) out[k] = a[k];
  return out;
}

export function loadApplications() {
  if (!existsSync(FILE)) return [];
  const doc = yaml.load(readFileSync(FILE, 'utf8'));
  const apps = Array.isArray(doc?.applications) ? doc.applications : [];
  for (const a of apps) migrateApplication(a); // tolerant of old values; only migrateApplicationsFile() writes
  return apps;
}

/** Migrate applications.yml on disk (idempotent): write it only when something changed. Returns how many applications changed. */
export function migrateApplicationsFile() {
  if (!existsSync(FILE)) return 0;
  const doc = yaml.load(readFileSync(FILE, 'utf8'));
  const apps = Array.isArray(doc?.applications) ? doc.applications : [];
  const n = apps.filter((a) => migrateApplication(a)).length;
  if (n) saveApplications(apps);
  return n;
}

export function saveApplications(apps) {
  const header = `# applications.yml — every application CV tailor.mjs produced, newest first.\n# status: ${STATUSES.join(' | ')}.  history: [{status | event, at, note?}], oldest first: every status change, interview, follow-up, follow-up done, next round and outcome. log: [{at, text}] activity and notes, newest last.  rejectionReason: why, when rejected.  interview: YYYY-MM-DD once you have one; brian-brennt sprints toward the nearest.\n# committed: skills the posting named that were NOT 'have' when the CV was made. Each has a brian-brennt tier to beat before the interview.\n# cv: the tailored file in cv/applications this one goes out with, when it is not its own <slug>.tex (two applications can share one). null: the master CV (cv/master), the default.\n# unlisted: skills the posting names that Alp lacks and a shared CV does not list, so nothing is claimed and nothing is owed.\n# updated: YYYY-MM-DD of the last status or interview change (staleness counts from it). followUp: YYYY-MM-DD to chase it (default: sent + 7 days); none: dismissed, no follow-up.\n# note: free text, up to 2000 characters, for yourself.\n# ghosted: no reply GHOST_DAYS (env, default 21) after applying; the desk suggests it, a status change makes it so.
# origin: 'job' or 'manual' when recorded without tailoring (no CV unless one is attached later); absent = tailored with tailor.mjs.
# sent: YYYY-MM-DD the application went out (date applied). url: the posting or application link. channel: linkedin | email | referral | company-site | other.
# contact: { name, link } (link = email or LinkedIn URL), terms: location / remote terms. All optional.
# archived: true + archivedAt: YYYY-MM-DD once it is out of the working list (closed statuses count as archived too).
# contacts: [{name, role, email, link}] up to 20.  salary: {min, max, currency, text}, or a plain string.
# Edit by hand or with: node track.mjs <slug> --status applied --interview 2026-11-20
`;
  writeFileSync(FILE, header + yaml.dump({ applications: apps }, { lineWidth: 120, noRefs: true }));
}

export function upsertApplication(entry) {
  const apps = loadApplications().filter((a) => a.slug !== entry.slug);
  apps.unshift(entry);
  saveApplications(apps);
  return apps;
}

/** Take an application out of applications.yml. Its CV file and any frozen PDF stay. Returns the entry removed. */
export function removeApplication(slug) {
  const apps = loadApplications();
  const a = apps.find((x) => x.slug === slug);
  if (!a) throw new Error(`no application ${slug}`);
  saveApplications(apps.filter((x) => x !== a));
  return a;
}

/** The tailored CV file an application names: its own <slug>.tex unless `cv` names another; null means the master. */
export const cvOf = (a) => (a.cv === undefined ? a.slug : a.cv);

/** The master CV every application goes out with unless a tailored one exists. Path relative to cv/. */
export const MASTER_REL = 'master/master-cv.pdf';
export const masterPath = (pipeline) => path.join(repoPath(pipeline, 'cv'), MASTER_REL);

/**
 * The CV an application goes out with. Tailored when cvOf(a) names an existing cv/applications/<x>.tex with a
 * \wanted line and cv/out/<x>.pdf exists; otherwise the master when there is one; otherwise none.
 * pdf is the path under cv/ (out/<x>.pdf or master/master-cv.pdf), null for none.
 */
export function effectiveCv(pipeline, a) {
  const cv = repoPath(pipeline, 'cv');
  const slug = cvOf(a);
  if (slug) {
    const tex = path.join(cv, 'applications', `${slug}.tex`);
    const pdf = path.join(cv, 'out', `${slug}.pdf`);
    if (existsSync(tex) && /^[ \t]*\\wanted\{/m.test(readFileSync(tex, 'utf8')) && existsSync(pdf)) return { source: 'tailored', slug, pdf: `out/${slug}.pdf` };
  }
  if (existsSync(masterPath(pipeline))) return { source: 'master', slug: null, pdf: MASTER_REL };
  return { source: 'none', slug: null, pdf: null };
}

/** The skill ids a CV lists for its posting: the \wanted{...} line tailor.mjs writes. [] when the file has none. */
export function wantedIds(texText) {
  const m = /^[ \t]*\\wanted\{([^}]*)\}/m.exec(String(texText));
  return m ? m[1].split(',').map((x) => x.trim()).filter(Boolean) : [];
}

/**
 * Point an application at a CV file, or at none (null). The gap skills its posting named are split
 * again: the ones that CV lists are `committed`, the rest are `unlisted`. Does not save.
 */
export function attachCv(pipeline, a, cvSlug) {
  if (cvSlug === null) { a.cv = null; return a; }
  const f = path.join(repoPath(pipeline, 'cv'), 'applications', `${cvSlug}.tex`);
  if (!existsSync(f)) throw new Error(`no CV at cv/applications/${cvSlug}.tex`);
  const listed = new Set(wantedIds(readFileSync(f, 'utf8')));
  const gaps = [...new Set([...(a.committed ?? []), ...(a.unlisted ?? [])])];
  if (cvSlug === a.slug) delete a.cv; else a.cv = cvSlug;
  a.committed = gaps.filter((id) => listed.has(id));
  const rest = gaps.filter((id) => !listed.has(id));
  if (rest.length) a.unlisted = rest; else delete a.unlisted;
  return a;
}

/**
 * Delete an application CV: the .tex and whatever was built from it in cv/out. Frozen PDFs in cv/sent
 * stay. Applications that went out with it keep their record and have no CV. Returns their slugs.
 */
export function deleteCv(pipeline, cvSlug) {
  const cv = repoPath(pipeline, 'cv');
  const f = path.join(cv, 'applications', `${cvSlug}.tex`);
  if (!existsSync(f)) throw new Error(`no CV at cv/applications/${cvSlug}.tex`);
  rmSync(f);
  const out = path.join(cv, 'out');
  if (existsSync(out)) for (const n of readdirSync(out)) if (n.startsWith(`${cvSlug}.`)) rmSync(path.join(out, n), { force: true });
  const apps = loadApplications();
  const used = apps.filter((a) => cvOf(a) === cvSlug);
  if (used.length) { for (const a of used) a.cv = null; saveApplications(apps); }
  return used.map((a) => a.slug);
}

/**
 * Copy the PDF an application goes out with (effectiveCv: its tailored CV, else the master) to
 * cv/sent/<slug>-<date>.pdf, and record it on the application (`sent`, `pdf`, `cvUsed`). A tailored PDF is checked
 * for placeholders first; the master is not (whoever uploaded it checked). Throws when there is no CV at all, or a
 * tailored PDF still has a placeholder: a CV with one of those was not sent, or should not have been.
 */
export function freezePdf(pipeline, a) {
  const cv = repoPath(pipeline, 'cv');
  const eff = effectiveCv(pipeline, a);
  if (eff.source === 'none') throw new Error(`${a.slug} has no CV: upload the master CV (cv/master/master-cv.pdf) or build a tailored one (cd cv && ./build.sh <slug>)`);
  const src = path.join(cv, eff.pdf);
  if (eff.source === 'tailored') {
    let text = null;
    try { text = execFileSync('pdftotext', [src, '-'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch { /* no pdftotext here; skip the check */ }
    if (text !== null) {
      // The token list is cv/placeholders.txt, shared with cv/build.sh.
      const tokens = readFileSync(path.join(cv, 'placeholders.txt'), 'utf8').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
      const re = new RegExp(tokens.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'g');
      const found = [...new Set((text.match(re) || []))];
      if (found.length) throw new Error(`cv/${eff.pdf} still has placeholders (${found.join(', ')}). Fix the .tex, rebuild, then mark it sent.`);
    } else {
      console.error('warning: pdftotext not found; could not check the PDF for placeholders');
    }
  }
  const rel = `sent/${a.slug}-${todayStr()}.pdf`;
  mkdirSync(path.join(cv, 'sent'), { recursive: true });
  copyFileSync(src, path.join(cv, rel));
  a.sent = a.sent || todayStr(); a.pdf = rel; a.cvUsed = eff.source; // the first send date stays; re-sending only refreezes the PDF
  return rel;
}

/** The game's view: open applications with their committed skills and whether a pack exists yet. */
export function buildTargets(pipeline) {
  const skills = loadSkills();
  const byId = new Map(skills.map((s) => [s.id, s]));
  const open = loadApplications().filter((a) => a.status !== 'offer' && !isArchived(a));
  return {
    generatedAt: new Date().toISOString(),
    applications: open.map((a) => ({
      slug: a.slug, company: a.company, title: a.title, url: a.url, status: a.status, created: a.created, interview: a.interview ?? null,
      skills: (a.committed ?? []).map((id) => {
        const s = byId.get(id);
        if (!s) return { id, name: id, state: 'unknown', tier: null, hasPack: false };
        return { id, name: s.name, state: s.state, tier: tierIdFor(s), hasPack: hasPack(pipeline, s) };
      }),
    })),
  };
}

/** Send targets.json to the game (local content dir and/or BRENNT_URL). Resolves to the destinations written. */
export function pushTargets(pipeline) {
  return publishFeed(pipeline, 'targets.json', buildTargets(pipeline));
}

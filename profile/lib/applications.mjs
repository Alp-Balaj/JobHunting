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
export const STATUSES = ['drafted', 'sent', 'interview', 'offer', 'rejected', 'withdrawn', 'ghosted'];
export const CLOSED_STATES = ['rejected', 'withdrawn', 'ghosted'];
export const STALE_DAYS = 21;       // a sent application with no change for this long is stale
export const DRAFT_STALE_DAYS = 14; // a drafted one that was never sent
export const FOLLOW_UP_DAYS = 7;    // default follow-up: this many days after sending
export const HISTORY_MAX = 100;     // status changes kept per application (newest)
export const LOG_MAX = 200;         // activity log entries kept per application (newest)
export const CONTACTS_MAX = 20;
const LIVE_STATES = ['sent', 'drafted'];

/** Archived by hand, or closed (rejected, withdrawn, ghosted): out of the working list, deletable. */
export const isArchived = (a) => a.archived === true || CLOSED_STATES.includes(a.status);

/** Set a status and stamp `updated`; `sent` also stamps `sent` the first time. Appends to `history` on a change. Keeps every other field. */
export function touchStatus(a, status) {
  const changed = a.status !== status;
  a.status = status;
  a.updated = todayStr();
  if (status === 'sent' && !a.sent) a.sent = todayStr();
  if (changed || !Array.isArray(a.history) || !a.history.length) {
    a.history = [...(Array.isArray(a.history) ? a.history : []), { status, at: new Date().toISOString() }].slice(-HISTORY_MAX);
  }
  return a;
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

/**
 * Follow-up and staleness of one application as of `today`. Dates are YYYY-MM-DD strings.
 * followUp: the explicit `followUp` if set, else sent + FOLLOW_UP_DAYS for a sent application.
 * stale: drafted or sent, with no change for STALE_DAYS (DRAFT_STALE_DAYS for drafts). Never for interview/offer/rejected/withdrawn.
 */
export function appHealth(a, today = todayStr()) {
  const status = a.status;
  const explicit = dayOf(a.followUp);
  const followUp = explicit ?? (status === 'sent' && dayOf(a.sent) ? addDays(dayOf(a.sent), FOLLOW_UP_DAYS) : null);
  const followUpDue = Boolean(followUp && status === 'sent' && followUp <= today);
  const ref = dayOf(a.updated) ?? dayOf(a.sent) ?? dayOf(a.created);
  const daysSince = ref ? daysBetween(ref, today) : null;
  const limit = status === 'drafted' ? DRAFT_STALE_DAYS : STALE_DAYS;
  const stale = LIVE_STATES.includes(status) && daysSince !== null && daysSince >= limit;
  const flags = [];
  if (followUpDue) flags.push('follow up due');
  if (stale) flags.push(`stale: no change in ${daysSince} days`);
  if (cvOf(a) === null) flags.push('no CV');
  return { followUp, followUpDue, stale, daysSince, flags };
}

export function loadApplications() {
  if (!existsSync(FILE)) return [];
  const doc = yaml.load(readFileSync(FILE, 'utf8'));
  return Array.isArray(doc?.applications) ? doc.applications : [];
}

export function saveApplications(apps) {
  const header = `# applications.yml — every application CV tailor.mjs produced, newest first.\n# status: ${STATUSES.join(' | ')}.  interview: YYYY-MM-DD once you have one; brian-brennt sprints toward the nearest.\n# committed: skills the posting named that were NOT 'have' when the CV was made. Each has a brian-brennt tier to beat before the interview.\n# cv: the file in cv/applications this one goes out with, when it is not its own <slug>.tex (two applications can share one); null once that file was deleted.\n# unlisted: skills the posting names that Alp lacks and a shared CV does not list, so nothing is claimed and nothing is owed.\n# updated: YYYY-MM-DD of the last status or interview change (staleness counts from it). followUp: YYYY-MM-DD to chase it (default: sent + 7 days).\n# note: free text, up to 300 characters, for yourself.\n# archived: true + archivedAt: YYYY-MM-DD once it is out of the working list (closed statuses count as archived too).\n# history: [{status, at}] every status change, at = ISO time. log: [{at, text}] activity and notes, newest last.\n# contacts: [{name, role, email, link}] up to 20.  salary: {min, max, currency, text}.\n# Edit by hand or with: node track.mjs <slug> --status sent --interview 2026-11-20\n`;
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

/** The CV file an application goes out with: its own <slug>.tex unless `cv` names another; null when it has none. */
export const cvOf = (a) => (a.cv === undefined ? a.slug : a.cv);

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
 * Copy the application's built PDF to cv/sent/<slug>-<date>.pdf after checking it carries no placeholder, and
 * record it on the application (`sent`, `pdf`). Throws when there is no PDF or a placeholder is in it:
 * a CV with one of those was not sent, or should not have been.
 */
export function freezePdf(pipeline, a) {
  const cv = repoPath(pipeline, 'cv');
  const from = cvOf(a);
  if (!from) throw new Error(`${a.slug} has no CV attached — give it one first (node track.mjs ${a.slug} --cv <name>)`);
  const src = path.join(cv, 'out', `${from}.pdf`);
  if (!existsSync(src)) throw new Error(`no PDF at cv/out/${from}.pdf — build it first (cd cv && ./build.sh ${from})`);
  let text = null;
  try { text = execFileSync('pdftotext', [src, '-'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch { /* no pdftotext here; skip the check */ }
  if (text !== null) {
    // Keep in sync with the placeholder grep in cv/build.sh: TODO, YOURHANDLE, YOURREPO, YOURAPP (bare YOURAPP also covers YOURAPP.example).
    const found = [...new Set((text.match(/TODO|YOURHANDLE|YOURREPO|YOURAPP/g) || []))];
    if (found.length) throw new Error(`cv/out/${from}.pdf still has placeholders (${found.join(', ')}). Fix the .tex, rebuild, then mark it sent.`);
  } else {
    console.error('warning: pdftotext not found; could not check the PDF for placeholders');
  }
  const rel = `sent/${a.slug}-${todayStr()}.pdf`;
  mkdirSync(path.join(cv, 'sent'), { recursive: true });
  copyFileSync(src, path.join(cv, rel));
  a.sent = todayStr(); a.pdf = rel;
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

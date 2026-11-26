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
export const STALE_DAYS = 21;       // a sent application with no change for this long is stale
export const DRAFT_STALE_DAYS = 14; // a drafted one that was never sent
export const FOLLOW_UP_DAYS = 7;    // default follow-up: this many days after sending
export const FOLLOW_UP_NONE = 'none'; // followUp value: dismissed. Suppresses the sent + FOLLOW_UP_DAYS default.
// No reply this many days after sending: the desk suggests marking it ghosted. Env GHOST_DAYS, default 21.
export const GHOST_DAYS = Number(process.env.GHOST_DAYS) || 21;
const LIVE_STATES = ['sent', 'drafted'];
const CLOSED = ['rejected', 'withdrawn', 'offer', 'ghosted'];
const BUCKET_RANK = { overdue: 0, today: 1, week: 2 };

const dayOf = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : (v ? String(v).slice(0, 10) : null));
const daysBetween = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000);
const addDays = (day, n) => new Date(Date.parse(day) + n * 86400000).toISOString().slice(0, 10);
const sentDayOf = (a) => dayOf(a.sent) ?? dayOf(a.updated) ?? dayOf(a.created);

/** Append one entry to `history` (oldest first). A missing history is seeded first (see historyOf). Mutates; does not save. */
export function logHistory(a, entry, day = todayStr()) {
  const row = Object.fromEntries(Object.entries({ date: day, ...entry }).filter(([, v]) => v !== undefined));
  if (!Array.isArray(a.history) || !a.history.length) a.history = historyOf(a);
  a.history.push(row);
  return a;
}

/**
 * What happened to an application, oldest first. Stored `history` when there is one; otherwise a seed from
 * created ('drafted') and sent ('sent'), which is shown but not stored (logHistory stores it on the first change).
 */
export function historyOf(a) {
  if (Array.isArray(a.history) && a.history.length) return a.history.map((h) => ({ ...h, date: dayOf(h.date) }));
  const seed = [];
  if (dayOf(a.created)) seed.push({ date: dayOf(a.created), status: 'drafted' });
  if (dayOf(a.sent)) seed.push({ date: dayOf(a.sent), status: 'sent' });
  return seed;
}

/** Set a status and stamp `updated`; `sent` also stamps `sent` the first time. Logs a history entry only when the status changes. Keeps every other field. */
export function touchStatus(a, status, note) {
  if (a.status !== status) logHistory(a, { status, note: note || undefined });
  a.status = status;
  a.updated = todayStr();
  if (status === 'sent' && !a.sent) a.sent = todayStr();
  return a;
}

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
 * round's day): it becomes the interview date, the status stays 'interview', and the round is logged.
 */
export function recordOutcome(a, outcome, { date, note } = {}) {
  if (outcome === 'next-round') {
    const d = dayOf(date);
    if (!d || !/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(Date.parse(d))) throw new Error('next-round needs the date of the next round (YYYY-MM-DD)');
    if (a.status !== 'interview') touchStatus(a, 'interview');
    a.interview = d;
    logHistory(a, { event: 'next-round', note: note ? `${d}: ${note}` : d });
    a.updated = todayStr();
    return a;
  }
  if (!['offer', 'rejected', 'ghosted'].includes(outcome)) throw new Error('outcome must be offer, rejected, ghosted or next-round');
  return touchStatus(a, outcome, note);
}

/**
 * Follow-up, staleness, ghosting and outcome of one application as of `today`. Dates are YYYY-MM-DD strings.
 * followUp: the explicit `followUp` if set; 'none' (dismissed) gives none; a missing one gives sent + FOLLOW_UP_DAYS for a sent application.
 * stale: drafted or sent, with no change for STALE_DAYS (DRAFT_STALE_DAYS for drafts). Never for interview/offer/rejected/withdrawn.
 * ghostSuggested: sent, and GHOST_DAYS or more since it was sent (daysSinceSent: from sent, else updated/created).
 * outcomeDue: interview status and the interview date has passed (outcomeDays: days since that date).
 */
export function appHealth(a, today = todayStr()) {
  const status = a.status;
  const dismissed = a.followUp === FOLLOW_UP_NONE;
  const explicit = dayOf(a.followUp);
  const followUp = dismissed ? null : (explicit ?? (status === 'sent' && dayOf(a.sent) ? addDays(dayOf(a.sent), FOLLOW_UP_DAYS) : null));
  const followUpDue = Boolean(followUp && status === 'sent' && followUp <= today);
  const ref = dayOf(a.updated) ?? dayOf(a.sent) ?? dayOf(a.created);
  const daysSince = ref ? daysBetween(ref, today) : null;
  const limit = status === 'drafted' ? DRAFT_STALE_DAYS : STALE_DAYS;
  const stale = LIVE_STATES.includes(status) && daysSince !== null && daysSince >= limit;
  const sentDay = sentDayOf(a);
  const daysSinceSent = sentDay ? daysBetween(sentDay, today) : null;
  const ghostSuggested = status === 'sent' && daysSinceSent !== null && daysSinceSent >= GHOST_DAYS;
  const iv = dayOf(a.interview);
  const outcomeDue = status === 'interview' && Boolean(iv) && iv < today;
  const outcomeDays = iv ? daysBetween(iv, today) : null;
  const flags = [];
  if (followUpDue) flags.push('follow up due');
  if (stale) flags.push(`stale: no change in ${daysSince} days`);
  if (ghostSuggested) flags.push('ghosted?');
  if (outcomeDue) flags.push('interview outcome needed');
  if (cvOf(a) === null) flags.push('no CV');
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
    if (CLOSED.includes(a.status)) continue;
    const h = appHealth(a, today);
    const base = { slug: a.slug, company: a.company, title: a.title };
    const iv = dayOf(a.interview);
    if (a.status === 'sent' && h.followUp) {
      const bucket = near(h.followUp);
      if (bucket) items.push({ ...base, kind: 'follow-up', date: h.followUp, bucket });
    }
    if (a.status === 'interview' && iv && iv >= today) {
      const bucket = near(iv);
      if (bucket) items.push({ ...base, kind: 'interview', date: iv, bucket });
    }
    if (h.outcomeDue) items.push({ ...base, kind: 'outcome', date: iv, bucket: 'overdue' });
    if (h.ghostSuggested) items.push({ ...base, kind: 'ghost', date: addDays(sentDayOf(a), GHOST_DAYS), bucket: 'overdue' });
  }
  return items.sort((x, y) => BUCKET_RANK[x.bucket] - BUCKET_RANK[y.bucket] || (x.date < y.date ? -1 : x.date > y.date ? 1 : 0));
}

export function loadApplications() {
  if (!existsSync(FILE)) return [];
  const doc = yaml.load(readFileSync(FILE, 'utf8'));
  return Array.isArray(doc?.applications) ? doc.applications : [];
}

export function saveApplications(apps) {
  const header = `# applications.yml — every application CV tailor.mjs produced, newest first.\n# status: ${STATUSES.join(' | ')}.  interview: YYYY-MM-DD once you have one; brian-brennt sprints toward the nearest.\n# committed: skills the posting named that were NOT 'have' when the CV was made. Each has a brian-brennt tier to beat before the interview.\n# cv: the file in cv/applications this one goes out with, when it is not its own <slug>.tex (two applications can share one); null once that file was deleted.\n# unlisted: skills the posting names that Alp lacks and a shared CV does not list, so nothing is claimed and nothing is owed.\n# updated: YYYY-MM-DD of the last status or interview change (staleness counts from it). followUp: YYYY-MM-DD to chase it (default: sent + 7 days); none: dismissed, no follow-up.\n# ghosted: no reply GHOST_DAYS (env, default 21) after sending; the desk suggests it, a status change makes it so.\n# history: [{date, status | event, note}] oldest first: every status change, interview, follow-up, follow-up done, next round and outcome. Missing = derived from created/sent.\n# note: free text, up to 300 characters, for yourself.\n# Edit by hand or with: node track.mjs <slug> --status sent --interview 2026-11-20\n`;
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
  a.sent = a.sent || todayStr(); a.pdf = rel; // the first send date stays; re-sending only refreezes the PDF
  return rel;
}

/** The game's view: open applications with their committed skills and whether a pack exists yet. */
export function buildTargets(pipeline) {
  const skills = loadSkills();
  const byId = new Map(skills.map((s) => [s.id, s]));
  const open = loadApplications().filter((a) => !['rejected', 'withdrawn', 'offer', 'ghosted'].includes(a.status));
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

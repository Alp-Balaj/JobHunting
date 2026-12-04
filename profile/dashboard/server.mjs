#!/usr/bin/env node
/**
 * dashboard/server.mjs — the web view over the whole pipeline.
 *
 *   npm run web            # http://127.0.0.1:4100
 *   PORT=4100 HOST=0.0.0.0 PASSPHRASE=... node dashboard/server.mjs   # when exposed beyond localhost
 *
 * Reads: jobscan/data (jobs.json, jd/), profile (skills, applications, companies, out/gaps.json), cv (applications/, out/).
 * Runs, one at a time: scan, fetch-jd, add-job, gaps, tailor, track, learn, build.sh. Every parameter that reaches a
 * command line is validated against a strict shape first; posting text is never passed to a shell.
 * Edits in place: applications.yml (status, CV, removal), shortlist.json, companies.json, the files in cv/applications,
 * and the profile (profile.yml and the cv/content blocks, through lib/desk-files.mjs, which checks every write).
 * /mcp is the same desk for Claude Code (dashboard/mcp.mjs), behind `Authorization: Bearer <MCP_TOKEN or PASSPHRASE>`.
 * /calendar.ics is the interviews and follow-ups as an iCal feed (lib/ical.mjs). It opens with a logged-in session, the
 * feed token (`?token=`, from ICS_TOKEN or derived from PASSPHRASE; the link is state.icsPath) or the MCP bearer.
 * No dependencies beyond js-yaml, which this repo already has.
 */
import http from 'node:http';
import { readFileSync, writeFileSync, existsSync, readdirSync, statSync, mkdirSync, copyFileSync } from 'node:fs';
import { spawn, execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, timingSafeEqual, createHmac } from 'node:crypto';
import * as yaml from 'js-yaml';
import { ROOT, OUT_DIR, loadPipeline, loadProfile, loadSkills, repoPath, urlKey, hasEvidence, evidenceShape, companyKey, inKosovo, slugify, todayStr } from '../lib/common.mjs';
import { fetchHearings } from '../lib/brennt.mjs';
import { loadApplications, saveApplications, upsertApplication, removeApplication, pushTargets, freezePdf, cvOf, effectiveCv, masterPath, attachCv, deleteCv, touchStatus, noteInterview, setInterview, setFollowUp, markFollowedUp, recordOutcome, historyOf, migrateApplicationsFile, normalizeStatus, appHealth, buildAgenda, isDay, postingKey, GHOST_DAYS, FOLLOW_UP_NONE, STATUSES, CLOSED_STATUSES, CHANNELS, isArchived, lastActivity, cleanContacts, cleanSalary, addLog, removeLog } from '../lib/applications.mjs';
import { computeStats } from '../lib/stats.mjs';
import { buildIcs } from '../lib/ical.mjs';
import { eligibilityOf, jobScore } from '../lib/eligibility.mjs';
import { hasPack, packPath, readManifest, teaches } from '../lib/packs.mjs';
import { bundle, unbundle } from '../lib/state.mjs';
import { readFile, writeFile, newBlock, profileFiles, hashOf } from '../lib/desk-files.mjs';
import { readPortals, writePortals, listEntries, checkEntry, editPortals, routes, routeOne, probes, SECTIONS, FORM_KEYS } from '../lib/sources.mjs';
import { createMcp } from './mcp.mjs';
import { createAutopilot } from './autopilot.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(__dirname, 'public');
const PORT = Number(process.env.PORT || 4100);
const HOST = process.env.HOST || '127.0.0.1';
const PASSPHRASE = process.env.PASSPHRASE || '';
// The bearer token /mcp wants. Without MCP_TOKEN it is the desk passphrase; with neither (a desk on localhost) /mcp is open.
const MCP_TOKEN = process.env.MCP_TOKEN || PASSPHRASE;
if (PASSPHRASE && !process.env.MCP_TOKEN) console.warn('WARNING: MCP_TOKEN is not set, so /mcp accepts the UI passphrase as its bearer token. Set a separate MCP_TOKEN (then update the Claude Code `desk` header) so a leaked UI passphrase does not also give Claude-level file access.');
// The calendar feed's token: ICS_TOKEN, or an HMAC of the passphrase, so the passphrase itself never goes in a URL.
const FEED_TOKEN = process.env.ICS_TOKEN || (PASSPHRASE ? createHmac('sha256', PASSPHRASE).update('desk-ics-feed').digest('hex').slice(0, 32) : '');
// 'local': everything runs here. 'cloud' (the container): pack authoring is refused, since packs are
// content that reaches the game through git, and the PC exchanges state with this desk via /api/sync.
const DESK_MODE = process.env.DESK_MODE === 'cloud' ? 'cloud' : 'local';
const SHORTLIST_FILE = path.join(ROOT, 'shortlist.json');
const COMPANIES_FILE = path.join(ROOT, 'companies.json');
if (HOST !== '127.0.0.1' && HOST !== 'localhost' && !PASSPHRASE) {
  console.error(`refusing to listen on ${HOST} without PASSPHRASE: the desk runs scripts and edits files.`);
  process.exit(1);
}

// Which commit is running: Railway sets RAILWAY_GIT_COMMIT_SHA in the container, a checkout on the PC asks git.
const VERSION = (() => {
  let commit = process.env.RAILWAY_GIT_COMMIT_SHA || '';
  if (!commit) { try { commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { /* not a checkout */ } }
  return { commit: commit || null, short: commit ? commit.slice(0, 7) : null, startedAt: new Date().toISOString(), mode: DESK_MODE };
})();

const pipeline = loadPipeline();
const P = { jobscan: repoPath(pipeline, 'jobscan'), cv: repoPath(pipeline, 'cv'), intprep: repoPath(pipeline, 'intprep') };

// ───────────────────────────── helpers ─────────────────────────────
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.pdf': 'application/pdf', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const json = (res, code, body) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); };
const text = (res, code, body, type = 'text/plain; charset=utf-8') => { res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store' }); res.end(body); };
const readJson = (f, fallback) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return fallback; } };
const SLUG = /^[a-z0-9][a-z0-9-]{0,47}$/;
const SKILL_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
// Chunks are joined as bytes and decoded once: decoding each chunk on its own turns a multi-byte
// character that straddles a chunk boundary into U+FFFD. `max` is bytes.
const readBody = (req, max = 2e6) => new Promise((resolve, reject) => { const chunks = []; let n = 0; req.on('data', (c) => { n += c.length; if (n > max) { reject(new Error('body too large')); req.destroy(); return; } chunks.push(c); }); req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8'))); req.on('error', reject); });
// The same for raw bytes (a PDF): the buffer as it came, never decoded.
const readBytes = (req, max) => new Promise((resolve, reject) => { const chunks = []; let n = 0; req.on('data', (c) => { n += c.length; if (n > max) { reject(Object.assign(new Error('body too large'), { code: 413 })); req.destroy(); return; } chunks.push(c); }); req.on('end', () => resolve(Buffer.concat(chunks))); req.on('error', reject); });

function shortlist() { return readJson(SHORTLIST_FILE, {}); }
function saveShortlist(s) { writeFileSync(SHORTLIST_FILE, JSON.stringify(s, null, 2) + '\n'); }
// What Alp wrote down about employers, keyed by companyKey(name): { name, tracked, muted, website, careers, note, updated }.
// The postings and applications of a company are found by the same key; only his own words are stored here.
function companies() { return readJson(COMPANIES_FILE, {}); }
function saveCompanies(c) { writeFileSync(COMPANIES_FILE, JSON.stringify(c, null, 2) + '\n'); }
const fail = (code, msg) => Object.assign(new Error(msg), { code });
// Edits that touch what a running command reads or writes wait for it.
const idle = () => { if (running && !running.done) throw fail(409, `busy: ${running.label}`); };

// One command at a time; the UI shows the log as it arrives through /api/log.
let running = null; // { id, label, log: [], done, ok, startedAt }
function run(label, steps) {
  if (running && !running.done) throw Object.assign(new Error(`busy: ${running.label}`), { code: 409 });
  running = { id: randomBytes(4).toString('hex'), label, log: [], done: false, ok: null, startedAt: Date.now() };
  const job = running;
  job.finished = (async () => {
    for (const s of steps) {
      job.log.push(`$ ${s.show}`);
      const ok = await new Promise((resolve) => {
        const child = spawn(s.cmd, s.args, { cwd: s.cwd, shell: false, env: { ...process.env, FORCE_COLOR: '0' } });
        if (s.stdin !== undefined) child.stdin.end(s.stdin);
        child.stdout.on('data', (d) => job.log.push(String(d).replace(/\s+$/, '')));
        child.stderr.on('data', (d) => job.log.push(String(d).replace(/\s+$/, '')));
        child.on('error', (e) => { job.log.push(`error: ${e.message}`); resolve(false); });
        child.on('close', (code) => resolve(code === 0));
      });
      if (!ok && !s.optional) { job.ok = false; job.done = true; return; }
    }
    job.ok = true; job.done = true;
  })().then(() => job);
  return job;
}
// For a caller that needs the outcome (an MCP tool): the job once it is done, or as it stands after `ms`.
const wait = (job, ms) => Promise.race([job.finished, new Promise((r) => setTimeout(() => r(job), ms).unref())]);
const node = (cwd, script, ...args) => ({ cmd: process.execPath, args: [script, ...args], cwd, show: `node ${script} ${args.join(' ')}`.trim() });

// ───────────────────────────── state ─────────────────────────────
function cvFiles() {
  const dir = path.join(P.cv, 'applications');
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => f.endsWith('.tex') && !f.startsWith('_')).map((f) => {
    const slug = f.slice(0, -4); const pdf = path.join(P.cv, 'out', `${slug}.pdf`);
    const st = statSync(path.join(dir, f));
    return { slug, tex: `applications/${f}`, updated: st.mtime.toISOString(), hasPdf: existsSync(pdf), pdfUpdated: existsSync(pdf) ? statSync(pdf).mtime.toISOString() : null };
  }).sort((a, b) => (a.updated < b.updated ? 1 : -1));
}

// The master CV (cv/master/master-cv.pdf): uploaded through PUT /api/master-cv, the default CV of every application.
function masterInfo() {
  const f = masterPath(pipeline);
  if (!existsSync(f)) return { exists: false, updated: null, size: null };
  const st = statSync(f);
  return { exists: true, updated: st.mtime.toISOString(), size: st.size };
}
// Recording an application attaches the master CV (cv: null means "the master", see effectiveCv). Without an upload there
// is nothing to attach, so say where to put one instead of recording silently without it. Applied: keep the PDF that went out.
const NO_MASTER = 'No master CV uploaded yet. Upload it on the CVs tab (Master CV), then record this again.';
function attachMasterTo(entry) {
  if (!masterInfo().exists) throw fail(409, NO_MASTER);
  if (entry.status === 'applied') { try { freezePdf(pipeline, entry); } catch (e) { throw fail(409, e.message); } }
  else entry.cvUsed = 'master';
}

// Parsed JSON files, re-read only when their mtime or size changes (a scan or a fetch rewrites them; no restart needed).
// Callers must treat the result as read-only.
const jsonCache = new Map(); // file -> { sig, value }
function readJsonCached(f, fallback) {
  let st; try { st = statSync(f); } catch { jsonCache.delete(f); return fallback; }
  const sig = `${st.mtimeMs}:${st.size}`; const hit = jsonCache.get(f);
  if (hit && hit.sig === sig) return hit.value;
  const value = readJson(f, fallback); jsonCache.set(f, { sig, value }); return value;
}
// The jd/ directory as a Map urlKey -> parsed file. The listing and each file's stat are checked every call (cheap);
// only new or changed files are parsed, and deleted ones drop out.
const jdCache = new Map(); // file -> { sig, key, d }
function loadJds() {
  const dir = path.join(P.jobscan, 'data', 'jd');
  let names; try { names = readdirSync(dir); } catch { jdCache.clear(); return new Map(); }
  const seen = new Set(); const out = new Map();
  for (const n of names) {
    if (!n.endsWith('.json')) continue;
    const f = path.join(dir, n); seen.add(f);
    let st; try { st = statSync(f); } catch { jdCache.delete(f); continue; }
    const sig = `${st.mtimeMs}:${st.size}`; let e = jdCache.get(f);
    if (!e || e.sig !== sig) { const d = readJson(f, null); e = { sig, key: d?.url ? urlKey(d.url) : null, d }; jdCache.set(f, e); }
    if (e.key) out.set(e.key, e.d);
  }
  for (const f of jdCache.keys()) if (!seen.has(f)) jdCache.delete(f);
  return out;
}

// What a card shows beside the title, from data the scan or the description already holds; nothing when neither says it.
const CUR = { USD: '$', EUR: '€', GBP: '£' };
const kfmt = (n, c) => { const v = Number(n); if (!Number.isFinite(v) || v <= 0) return ''; return `${c}${v >= 1000 ? `${Math.round(v / 100) / 10}k` : v}`; };
function salaryText(row, text) {
  const s = row.salary;
  if (s && typeof s === 'object' && (s.min || s.max)) {
    const code = String(s.currency || '').toUpperCase(); const c = CUR[code] ?? (code ? `${code} ` : '');
    const a = kfmt(s.min, c); const b = kfmt(s.max, c); const per = /hour/i.test(String(s.period || '')) ? '/h' : '';
    return (a && b && a !== b ? `${a}–${b}` : a || b) + per;
  }
  const m = /(?:[€$£]|\b(?:EUR|USD|GBP)\s?)\s?\d{2,3}(?:[,.]\d{3})?\s?[kK]?\s?(?:-|–|—|to)\s?(?:[€$£]\s?)?\d{2,3}(?:[,.]\d{3})?\s?[kK]?(?:\s?(?:EUR|USD|GBP|€|\$|£))?/.exec(String(text || '').slice(0, 20000));
  return m ? m[0].replace(/\s+/g, ' ').trim() : '';
}
function timezoneText(text) {
  const t = String(text || '').slice(0, 20000); const out = [];
  for (const re of [/\b(?:UTC|GMT)\s?[+-]\s?\d{1,2}(?::\d{2})?\b/gi, /\b(?:CET|CEST|EET|EEST|EST|EDT|PST|PDT|CST|IST)\b(?=\s+(?:time\s?zone|hours|overlap))/g, /\b(?:EU|EMEA|European|US|North American|APAC|Americas)\s+(?:time\s?zones?|hours)\b/gi]) for (const m of t.matchAll(re)) { const v = m[0].replace(/\s+/g, ' ').trim(); if (!out.some((x) => x.toLowerCase() === v.toLowerCase())) out.push(v); }
  return out.slice(0, 2).join(' / ');
}
const triageSlug = (company, apps) => { const base = String(company || 'application').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'application'; let s = base; for (let n = 2; apps.some((a) => a.slug === s) || existsSync(path.join(P.cv, 'applications', `${s}.tex`)); n++) s = `${base}-${n}`; return s; };

function state() {
  const scan = readJsonCached(path.join(P.jobscan, 'data', 'jobs.json'), { scannedAt: null, stats: [], jobs: [] });
  const gaps = readJsonCached(path.join(OUT_DIR, 'gaps.json'), { jobs: [], backlog: [], generatedAt: null });
  const gapByIdx = new Map(gaps.jobs.map((j) => [j.idx, j]));
  const jd = loadJds();
  const apps = loadApplications();
  const appByUrl = new Map(apps.map((a) => [postingKey(a.url), a]));
  const sl = shortlist();
  const cos = companies();
  const skills = loadSkills();
  const byId = new Map(skills.map((s) => [s.id, s]));
  // A CV is one file; the applications that go out with it are listed on it.
  const files = cvFiles().map((f) => ({ ...f, usedBy: apps.filter((a) => cvOf(a) === f.slug).map((a) => ({ slug: a.slug, company: a.company, title: a.title, status: a.status })) }));
  const fileBySlug = new Map(files.map((f) => [f.slug, f]));
  // What goes out with an application: its tailored CV when one exists, else the master CV (cvSource: 'tailored' | 'master' | 'none').
  const cvView = (a) => {
    const e = effectiveCv(pipeline, a);
    return { cvSource: e.source, cvSlug: e.slug, cvPdf: e.source === 'master' ? '/pdf/master.pdf' : e.source === 'tailored' ? `/pdf/${e.slug}.pdf` : null };
  };
  const today = todayStr();

  const jobs = scan.jobs.map((j, i) => {
    const idx = i + 1; const key = urlKey(j.url); const g = gapByIdx.get(idx); const d = jd.get(key); const a = appByUrl.get(postingKey(j.url)); const s = sl[key] || {};
    const co = companyKey(j.company); const muted = !!cos[co]?.muted;   // a muted company's postings are hidden like any other hidden row
    const elig = eligibilityOf(j);
    const cvv = a ? cvView(a) : null;
    return {
      idx, key, title: j.title, company: j.company, companyKey: co, location: j.location, kosovo: inKosovo(j.location) && j.apply !== 'home-onsite', url: j.url, source: j.source, via: j.via ?? null,
      apply: j.apply ?? null, applyWhy: j.applyWhy ?? '', applyFlags: Array.isArray(j.applyFlags) ? j.applyFlags : [],
      postedAt: j.postedAt ? new Date(j.postedAt).toISOString().slice(0, 10) : null,
      firstSeen: j.firstSeen ? new Date(j.firstSeen).toISOString().slice(0, 10) : null,
      isNew: Boolean(j.firstSeen && scan.scannedAt && new Date(j.firstSeen).toISOString().slice(0, 10) === String(scan.scannedAt).slice(0, 10)),
      gone: j.seenToday === false ? (j.lastSeen ? new Date(j.lastSeen).toISOString().slice(0, 10) : true) : false,
      alsoAt: Array.isArray(j.alsoAt) ? j.alsoAt : [],
      jd: d ? { status: d.status, chars: d.chars || 0, fetchedAt: d.fetchedAt, method: d.method ?? null } : null,
      coverage: g?.coverage ?? null, requirements: g?.requirements ?? null,
      skills: g ? g.skills : null,
      application: a ? { slug: a.slug, status: a.status, interview: a.interview ?? null, cv: fileBySlug.has(cvOf(a)) ? cvOf(a) : null, cvSource: cvv.cvSource, cvSlug: cvv.cvSlug, origin: a.origin ?? null, sent: a.sent ? String(a.sent instanceof Date ? a.sent.toISOString() : a.sent).slice(0, 10) : null } : null,
      tailored: cvv?.cvSource === 'tailored',
      wanted: !!s.wanted, hidden: !!s.hidden || muted, muted, note: s.note || '',
      elig: { level: elig.level, reason: elig.reason, signals: elig.signals },
      salary: salaryText(j, d?.text) || null, tz: timezoneText(`${j.location} ${d?.text ?? ''}`) || null,
      score: jobScore({ level: elig.level, coverage: g?.coverage ?? null, postedAt: j.postedAt, firstSeen: j.firstSeen }),
    };
  });

  const manifest = readManifest(pipeline);
  const packsDir = path.join(P.intprep, 'content', 'packs');
  const pendingPacks = existsSync(packsDir) ? readdirSync(packsDir).filter((f) => /^[a-z0-9][a-z0-9-]*\.json$/.test(f) && !manifest.packs.includes(`content/packs/${f}`)).map((f) => f.slice(0, -5)) : [];

  const applications = apps.map((a) => ({
    ...a,
    history: historyOf(a),
    companyKey: companyKey(a.company),
    cv: cvOf(a),
    file: fileBySlug.get(cvOf(a)) || null,
    ...cvView(a),
    health: appHealth(a, today),
    lastActivity: lastActivity(a), archivedView: isArchived(a),
    history: a.history ?? [], log: a.log ?? [], contacts: a.contacts ?? [],
    committedSkills: (a.committed || []).map((id) => { const s = byId.get(id); return { id, name: s?.name ?? id, state: s?.state ?? 'unknown', tier: s?.tier ?? null, hasPack: s ? hasPack(pipeline, s) : false, pending: pendingPacks.includes(id) }; }),
    unlistedSkills: (a.unlisted || []).map((id) => ({ id, name: byId.get(id)?.name ?? id })),
  }));

  const profile = loadProfile();
  return {
    now: new Date().toISOString(),
    candidate: profile.candidate, paths: P,
    scan: { scannedAt: scan.scannedAt, stats: scan.stats, total: scan.jobs.length, summary: scan.summary ?? null },
    gapsGeneratedAt: gaps.generatedAt,
    jobs, applications, files, master: masterInfo(), companies: cos, sources: sourcesState(scan, jobs),
    // hasPack from the manifest now, not from gaps.json: a tier id in skills.yml is not a lesson, and packs land between scans.
    backlog: (gaps.backlog || []).map((b) => ({ ...b, hasPack: teaches(manifest, byId.get(b.id)) })),
    skills: skills.map((s) => ({ id: s.id, name: s.name, category: s.category, state: s.state, evidence: s.evidence, tier: s.tier ?? null, confirm: s.confirm ?? null, proven: hasEvidence(s), hasPack: hasPack(pipeline, s), pending: pendingPacks.includes(s.id) })),
    profileFiles: profileFiles(),
    pendingPacks, statuses: STATUSES, mode: DESK_MODE, version: VERSION,
    ghostDays: GHOST_DAYS, agenda: buildAgenda(apps, today),
    icsPath: FEED_TOKEN ? `/calendar.ics?token=${FEED_TOKEN}` : '/calendar.ics',
    running: running ? { id: running.id, label: running.label, done: running.done, ok: running.ok } : null,
  };
}

// The Sources tab: every portals.yml entry with where it routes, what the last scan and the last probe made
// of it, and how many of the desk's postings came from it.
function sourcesState(scan, jobs) {
  const { text, doc, error } = readPortals();
  const r = routes(); const pr = probes();
  const entries = error ? [] : listEntries(doc);
  const statBy = new Map((scan.stats || []).map((x) => [x.name, x]));
  // A row scanned before rows carried `via` is credited to the one entry its provider serves, when there is one.
  const byProvider = new Map();
  for (const { entry } of entries) { const p = r.routes?.[entry?.name]?.provider; if (p) byProvider.set(p, byProvider.has(p) ? null : entry.name); }
  // Failing that, a company board is named after its employer.
  const byEmployer = new Map(entries.filter((x) => x.section === 'tracked_companies').map(({ entry }) => [`${r.routes?.[entry?.name]?.provider}:${companyKey(String(entry?.name ?? ''))}`, entry.name]));
  const viaOf = (j) => j.via || byProvider.get(j.source) || byEmployer.get(`${j.source}:${companyKey(j.company)}`) || null;
  const count = new Map();
  for (const j of jobs) {
    const v = viaOf(j); if (!v) continue;
    const c = count.get(v) || { live: 0, fresh: 0, wanted: 0, applied: 0, gone: 0 };
    if (j.gone) c.gone++; else { c.live++; if (j.isNew) c.fresh++; }
    if (j.wanted) c.wanted++; if (j.application) c.applied++;
    count.set(v, c);
  }
  for (const j of jobs) if (!j.via) j.via = viaOf(j);
  const excluded = new Map();
  for (const x of scan.excluded || []) { const v = x.via || byProvider.get(x.source); if (v) { if (!excluded.has(v)) excluded.set(v, []); excluded.get(v).push({ title: x.title, company: x.company, location: x.location, url: x.url, applyWhy: x.applyWhy }); } }
  return {
    hash: hashOf(text), error, routeError: r.error || null,
    providers: (r.providers || []).map((p) => p.id),
    detecting: (r.providers || []).filter((p) => p.detects).map((p) => p.id),
    retainDays: doc?.retain_days ?? 0,
    entries: entries.map(({ section, index, entry }) => {
      const name = String(entry?.name ?? ''); const route = r.routes?.[name] || null;
      const extra = Object.fromEntries(Object.entries(entry || {}).filter(([k]) => !FORM_KEYS.includes(k)));
      return {
        name, section, index, entry, extra: Object.keys(extra).length ? yaml.dump(extra, { lineWidth: -1, flowLevel: 2 }).trimEnd() : '',
        enabled: entry?.enabled !== false, route, stat: statBy.get(name) || null, probe: pr[name] || null,
        postings: count.get(name) || { live: 0, fresh: 0, wanted: 0, applied: 0, gone: 0 }, excluded: excluded.get(name) || [],
      };
    }),
  };
}

// One entry from the form: its fields, plus the keys the form has no field for, typed as YAML.
function entryFromBody(body) {
  const e = body.entry && typeof body.entry === 'object' && !Array.isArray(body.entry) ? body.entry : {};
  const out = {};
  const str = (v, max) => (v === undefined || v === null ? undefined : String(v).replace(/\s+/g, ' ').trim().slice(0, max) || undefined);
  out.name = str(e.name, 80);
  const url = str(e.careers_url, 500); if (url) out.careers_url = url;
  const provider = str(e.provider, 40); if (provider) out.provider = provider;
  for (const k of ['remote_board', 'fetchDetails']) if (e[k] === true) out[k] = true;
  const scope = str(e.remote_scope, 80); if (scope) out.remote_scope = scope;
  if (e.max_pages !== undefined && e.max_pages !== null && e.max_pages !== '') out.max_pages = Number(e.max_pages);
  if (body.extra !== undefined && String(body.extra).trim()) {
    let x; try { x = yaml.load(String(body.extra).slice(0, 20000)); } catch (err) { throw fail(400, `Other settings are not valid YAML: ${err.message.split('\n')[0]}`); }
    if (!x || typeof x !== 'object' || Array.isArray(x)) throw fail(400, 'Other settings must be key: value lines');
    for (const [k, v] of Object.entries(x)) {
      if (FORM_KEYS.includes(k)) throw fail(400, `${k} has its own field; set it there`);
      if (!/^[A-Za-z_][\w-]{0,40}$/.test(k)) throw fail(400, `${k} is not a setting name`);
      out[k] = v;
    }
  }
  out.enabled = e.enabled !== false;
  return out;
}

function sourceChange(change, base) {
  const { text, error } = readPortals();
  if (error) throw fail(409, `portals.yml does not parse (${error}); fix it in the YAML editor first`);
  if (base && base !== hashOf(text)) throw Object.assign(fail(409, 'portals.yml changed since this page loaded it (another tab, Claude, or a sync); look again and redo the change'), { conflict: true });
  writePortals(editPortals(text, change));
}
const findSource = (name) => { const { doc } = readPortals(); const hit = listEntries(doc).find((x) => x.entry?.name === name); if (!hit) throw fail(404, `no source named ${name}`); return hit; };

// ───────────────────────────── actions ─────────────────────────────
// Fields Alp types into an application: one line each (the note keeps its lines), trimmed and capped. A key sent
// empty comes back as '' so the caller can clear it.
const FIELD_CAPS = { company: 120, title: 200, salary: 80, terms: 120, contactName: 120, contactLink: 200, note: 2000 };
const FIELD_LABELS = { company: 'Company', title: 'Job title', salary: 'Salary', terms: 'Terms', contactName: 'Contact name', contactLink: 'Contact link', note: 'Note' };
function fieldsOf(body, keys) {
  const out = {};
  for (const k of keys) {
    if (body[k] === undefined) continue;
    const v = k === 'note' ? String(body[k] ?? '').trim() : String(body[k] ?? '').replace(/\s+/g, ' ').trim();
    if (v.length > FIELD_CAPS[k]) throw fail(400, `${FIELD_LABELS[k]} is longer than ${FIELD_CAPS[k]} characters`);
    out[k] = v;
  }
  return out;
}
// A link Alp typed: http(s), at most 2000 characters, kept as typed (matching is by the exact string the scan stored). '' for none.
function linkOf(v) {
  const s = String(v ?? '').trim(); if (!s) return '';
  let u; try { u = new URL(s); } catch { throw fail(400, 'the link must be http(s)'); }
  if (!/^https?:$/.test(u.protocol) || s.length > 2000) throw fail(400, 'the link must be http(s)');
  return s;
}
// A day Alp typed (YYYY-MM-DD), or today when none was given.
function dayOrToday(v) {
  if (v === undefined || v === null || v === '') return todayStr();
  const s = String(v); if (!DATE.test(s) || Number.isNaN(Date.parse(s))) throw fail(400, 'the date is a day, YYYY-MM-DD');
  return s;
}
const jobRows = () => readJson(path.join(P.jobscan, 'data', 'jobs.json'), { jobs: [] }).jobs || [];
// A new application's name: the company's, then -2, -3 ... while another application or a CV file has it.
function freeSlug(company, apps) {
  const base = slugify(company).slice(0, 40).replace(/-+$/, '') || 'application';
  const taken = (s) => apps.some((a) => a.slug === s) || existsSync(path.join(P.cv, 'applications', `${s}.tex`));
  let s = base;
  for (let n = 2; taken(s); n++) s = `${base}-${n}`;
  return s;
}
const contactOf = (f) => { const c = {}; if (f.contactName) c.name = f.contactName; if (f.contactLink) c.link = f.contactLink; return Object.keys(c).length ? { contact: c } : {}; };

async function action(body) {
  const t = body?.type;
  const st = () => state();
  if (DESK_MODE === 'cloud' && (t === 'learn' || t === 'register')) {
    throw Object.assign(new Error('Packs are written on the PC (/learn <id>), committed and pushed; the game redeploys with them.'), { code: 409 });
  }
  switch (t) {
    case 'scan': {
      const since = Number.isInteger(body.since) && body.since > 0 && body.since <= 60 ? String(body.since) : '3';
      return run('Scan boards, fetch new descriptions, redo gap analysis', [
        node(P.jobscan, 'scan.mjs'),
        { ...node(P.jobscan, 'fetch-jd.mjs', '--since', since), optional: true },
        node(ROOT, 'gaps.mjs', '--push'),
      ]);
    }
    case 'fetch': {
      const idx = body.idx; if (!Number.isInteger(idx) || idx < 1 || idx > 5000) throw Object.assign(new Error('bad idx'), { code: 400 });
      return run(`Fetch description for #${idx}`, [{ ...node(P.jobscan, 'fetch-jd.mjs', '--ids', String(idx), '--force'), optional: true }, node(ROOT, 'gaps.mjs', '--push')]);
    }
    case 'paste': {
      // The description of a listed posting, copied by Alp from the page in his own browser: for pages a program
      // is not served (Talenta's checkpoint). The text goes in on stdin, never through a shell or an argv entry.
      const idx = body.idx; if (!Number.isInteger(idx) || idx < 1 || idx > 5000) throw Object.assign(new Error('bad idx'), { code: 400 });
      const pasted = String(body.text ?? '').trim().slice(0, 20000);
      if (pasted.length < 200) throw Object.assign(new Error('That is too short to be a description: copy the whole posting.'), { code: 400 });
      return run(`Store the pasted description for #${idx}`, [{ ...node(P.jobscan, 'fetch-jd.mjs', '--ids', String(idx), '--stdin'), stdin: pasted, show: `node fetch-jd.mjs --ids ${idx} --stdin` }, node(ROOT, 'gaps.mjs', '--push')]);
    }
    case 'gaps': return run('Redo gap analysis', [node(ROOT, 'gaps.mjs', '--push')]);
    case 'add': {
      // A posting the scan does not cover. The fields are argv entries of a spawn without a shell; a pasted
      // description goes in on stdin. add-job.mjs fetches the page once, behind the same SSRF guard as fetch-jd.
      let u; try { u = new URL(String(body.url || '').trim()); } catch { throw Object.assign(new Error('that is not a link'), { code: 400 }); }
      if (!/^https?:$/.test(u.protocol) || u.href.length > 2000) throw Object.assign(new Error('the link must be http(s)'), { code: 400 });
      const args = ['add-job.mjs', u.href];
      for (const k of ['title', 'company', 'location']) { const v = String(body[k] ?? '').replace(/\s+/g, ' ').trim().slice(0, 200); if (v) args.push(`--${k}`, v); }
      const pasted = String(body.text ?? '').trim().slice(0, 20000);
      if (pasted) args.push('--stdin');
      return run(`Add posting from ${u.hostname}`, [{ ...node(P.jobscan, ...args), stdin: pasted || undefined, show: `node add-job.mjs ${u.href}` }, node(ROOT, 'gaps.mjs', '--push')]);
    }
    case 'tailor': {
      const idx = body.idx; if (!Number.isInteger(idx) || idx < 1) throw Object.assign(new Error('bad idx'), { code: 400 });
      const slug = String(body.slug || '').trim(); if (!SLUG.test(slug)) throw Object.assign(new Error('slug must be lowercase letters, digits and dashes'), { code: 400 });
      // The name is the application's, one posting each: a second posting at the same company takes another.
      const row = readJson(path.join(P.jobscan, 'data', 'jobs.json'), { jobs: [] }).jobs[idx - 1];
      const owner = loadApplications().find((a) => a.slug === slug);
      if (owner && row && owner.url !== row.url) throw fail(409, `${slug} is already the ${owner.company} application (${owner.title}). Give this one another name.`);
      // `master`: the posting goes out with the master CV. tailor.mjs records the application (cv: null) and writes no file;
      // no CV has to exist first. This is the default; a tailored CV is the optional step after it.
      if (body.master === true) return run(`Record the ${slug} application with the master CV`, [node(ROOT, 'tailor.mjs', String(idx), '--slug', slug, '--master')]);
      // With `cv` the posting goes out with a CV that exists: tailor.mjs records the application and writes no file.
      if (body.cv !== undefined) {
        const cv = String(body.cv); if (!SLUG.test(cv)) throw fail(400, 'bad cv');
        if (!existsSync(path.join(P.cv, 'applications', `${cv}.tex`))) throw fail(404, `no CV named ${cv}`);
        return run(`Record the ${slug} application with the ${cv} CV`, [node(ROOT, 'tailor.mjs', String(idx), '--slug', slug, '--cv', cv)]);
      }
      // --fit: tailor builds the PDF itself and shrinks the page step by step until it is one page (two with pages: 2).
      const args = ['tailor.mjs', String(idx), '--slug', slug, '--fit']; if (body.force) args.push('--force');
      if (body.pages !== undefined) { if (![1, 2].includes(body.pages)) throw fail(400, 'pages is 1 or 2'); args.push('--pages', String(body.pages)); }
      return run(`Generate CV ${slug} from #${idx}`, [node(ROOT, ...args)]);
    }
    case 'build': {
      const slug = String(body.slug || ''); if (!SLUG.test(slug)) throw Object.assign(new Error('bad slug'), { code: 400 });
      // build.sh exits 1 while a placeholder (TODO, YOURHANDLE, YOURREPO, YOURAPP) is in the PDF; the PDF is still written and the log says what is left.
      return run(`Build ${slug}.pdf`, [{ cmd: 'bash', args: ['./build.sh', slug], cwd: P.cv, show: `./build.sh ${slug}`, optional: true }]);
    }
    case 'learn': {
      const id = String(body.id || ''); if (!SKILL_ID.test(id)) throw Object.assign(new Error('bad skill id'), { code: 400 });
      return run(`Start a lesson skeleton for ${id}`, [node(ROOT, 'learn.mjs', id), node(ROOT, 'gaps.mjs', '--push')]);
    }
    case 'register': {
      const id = String(body.id || ''); if (!SKILL_ID.test(id)) throw Object.assign(new Error('bad skill id'), { code: 400 });
      return run(`Register pack for ${id}`, [node(ROOT, 'learn.mjs', id, '--register'), node(ROOT, 'gaps.mjs', '--push')]);
    }
    case 'promote': {
      // "Promote to have": promote.mjs itself decides, with the hearing read from the running game (--progress game)
      // and the evidence Alp typed. The desk never passes --skip-hearing, so a refusal there is final here.
      const id = String(body.id || ''); if (!SKILL_ID.test(id)) throw fail(400, 'bad skill id');
      if (!loadSkills().some((s) => s.id === id)) throw fail(404, `no skill ${id}`);
      const evidence = (Array.isArray(body.evidence) ? body.evidence : []).map((e) => String(e).trim()).filter(Boolean);
      if (!evidence.length) throw fail(400, 'type the evidence: a link (repo, demo, write-up) or a cv block such as content/projects/x.tex');
      if (evidence.length > 5) throw fail(400, 'five evidence entries at most');
      const bad = evidence.find((e) => !evidenceShape(e)); if (bad) throw fail(400, `not a link or a cv block path: ${bad}`);
      return run(`Promote ${id} to have`, [
        node(ROOT, 'promote.mjs', id, '--to', 'have', ...evidence.flatMap((e) => ['--evidence', e]), '--progress', 'game'),
        { ...node(ROOT, 'gaps.mjs', '--push'), optional: true },
      ]);
    }
    case 'track': {
      const slug = String(body.slug || ''); if (!SLUG.test(slug)) throw Object.assign(new Error('bad slug'), { code: 400 });
      idle();
      const apps = loadApplications(); const a = apps.find((x) => x.slug === slug); if (!a) throw Object.assign(new Error('no such application'), { code: 404 });
      if (body.status !== undefined) {
        body.status = normalizeStatus(body.status);
        if (!STATUSES.includes(body.status)) throw Object.assign(new Error('bad status'), { code: 400 });
        // Marking it applied keeps the PDF that went out (cv/sent/); no PDF, or one with a placeholder, is not sent.
        // A recorded application (origin, no CV) has no PDF to keep: it goes out as the posting was applied to.
        if (body.status === 'applied' && a.status !== 'applied' && !(a.origin && cvOf(a) === null && effectiveCv(pipeline, a).source === 'none')) { try { freezePdf(pipeline, a); } catch (e) { throw Object.assign(e, { code: 409 }); } }
        // historyNote: the reason written into the history entry (a ghosting, say), not the application's note.
        touchStatus(a, body.status, { rejectionReason: body.rejectionReason ? String(body.rejectionReason) : undefined, note: body.historyNote === undefined || body.historyNote === null ? undefined : String(body.historyNote).slice(0, 200) });
        // An open status brings an archived application back into the working list.
        if (!CLOSED_STATUSES.includes(body.status) && a.archived) { delete a.archived; delete a.archivedAt; }
      } else if (body.rejectionReason !== undefined && a.status === 'rejected') {
        if (body.rejectionReason) a.rejectionReason = String(body.rejectionReason).slice(0, 300); else delete a.rejectionReason;
      }
      if (body.interview !== undefined) { if (body.interview !== null && !isDay(body.interview)) throw Object.assign(new Error('bad date'), { code: 400 }); setInterview(a, body.interview); if (body.interview && body.status === undefined) noteInterview(a); }
      if (body.note !== undefined) a.note = String(body.note).slice(0, 2000);
      saveApplications(apps); await pushTargets(pipeline);
      return { sync: true, state: st() };
    }
    case 'followUp': {
      // The follow-up date of an application (YYYY-MM-DD), or 'none' / null / '' to dismiss it, and when given, its note.
      const slug = String(body.slug || ''); if (!SLUG.test(slug)) throw fail(400, 'bad slug');
      idle();
      const apps = loadApplications(); const a = apps.find((x) => x.slug === slug); if (!a) throw fail(404, 'no such application');
      if (body.followUp !== undefined) {
        const v = body.followUp === null || body.followUp === '' ? FOLLOW_UP_NONE : String(body.followUp);
        if (v !== FOLLOW_UP_NONE && !isDay(v)) throw fail(400, 'the follow-up date is a real day, YYYY-MM-DD, or none to dismiss it');
        setFollowUp(a, v);
      }
      if (body.note !== undefined) a.note = String(body.note).slice(0, 2000);
      saveApplications(apps);
      return { sync: true, state: st() };
    }
    case 'followedUp': {
      // The chase is done: the next follow-up (YYYY-MM-DD, a week on when absent) and an optional note for the history.
      const slug = String(body.slug || ''); if (!SLUG.test(slug)) throw fail(400, 'bad slug');
      const apps = loadApplications(); const a = apps.find((x) => x.slug === slug); if (!a) throw fail(404, 'no such application');
      const next = body.next === undefined || body.next === null || body.next === '' ? undefined : String(body.next);
      if (next !== undefined && (!DATE.test(next) || Number.isNaN(Date.parse(next)))) throw fail(400, 'next is a day, YYYY-MM-DD');
      markFollowedUp(a, { next, note: body.note === undefined || body.note === null ? undefined : String(body.note).slice(0, 200) });
      saveApplications(apps);
      return { sync: true, state: st() };
    }
    case 'outcome': {
      // How an interview ended (offer, rejected, ghosted), or another round on `date` (next-round).
      const slug = String(body.slug || ''); if (!SLUG.test(slug)) throw fail(400, 'bad slug');
      const apps = loadApplications(); const a = apps.find((x) => x.slug === slug); if (!a) throw fail(404, 'no such application');
      const outcome = String(body.outcome || '');
      if (!['offer', 'rejected', 'ghosted', 'next-round'].includes(outcome)) throw fail(400, 'outcome is offer, rejected, ghosted or next-round');
      const date = body.date === undefined || body.date === null || body.date === '' ? undefined : String(body.date);
      if (outcome === 'next-round' && (!date || !DATE.test(date) || Number.isNaN(Date.parse(date)))) throw fail(400, 'next-round needs the date of the next round, YYYY-MM-DD');
      const note = body.note === undefined || body.note === null ? undefined : String(body.note).slice(0, 200);
      try { recordOutcome(a, outcome, { date, note }); } catch (e) { throw fail(400, e.message); }
      saveApplications(apps); await pushTargets(pipeline);
      return { sync: true, state: st() };
    }
    case 'app-cv': {
      // Which CV an application goes out with: another one's (shared), its own, or none.
      const slug = String(body.slug || ''); if (!SLUG.test(slug)) throw fail(400, 'bad slug');
      const cv = body.cv === null ? null : String(body.cv || ''); if (cv !== null && !SLUG.test(cv)) throw fail(400, 'bad cv');
      idle();
      const apps = loadApplications(); const a = apps.find((x) => x.slug === slug); if (!a) throw fail(404, 'no such application');
      try { attachCv(pipeline, a, cv); } catch (e) { throw Object.assign(e, { code: 404 }); }
      saveApplications(apps); await pushTargets(pipeline);
      return { sync: true, state: st() };
    }
    case 'app-record': {
      // One click on a posting: Alp applied to it (applied) or means to (saved). Recorded with no CV; app-cv gives it one later.
      const idx = body.idx; if (!Number.isInteger(idx) || idx < 1) throw fail(400, 'bad idx');
      const status = normalizeStatus(body.status); if (status !== 'applied' && status !== 'saved') throw fail(400, 'status is applied or saved');
      const date = dayOrToday(body.date);
      const row = jobRows()[idx - 1]; if (!row?.url) throw fail(404, `no posting #${idx}`);
      const apps = loadApplications();
      const hit = apps.find((a) => a.url === row.url);
      if (hit) {
        const prevStatus = hit.status;
        // Saving never moves an application that exists, and sending never moves one that is past applied back.
        if (status === 'saved' || prevStatus !== 'saved') return { sync: true, state: st(), created: false, unchanged: true, slug: hit.slug, prevStatus };
        const sentDay = hit.sent;
        if (effectiveCv(pipeline, hit).source === 'none') throw fail(409, NO_MASTER);
        touchStatus(hit, 'applied');
        if (!sentDay) hit.sent = date;
        try { freezePdf(pipeline, hit); } catch (e) { throw fail(409, e.message); }
        saveApplications(apps); await pushTargets(pipeline);
        return { sync: true, state: st(), created: false, slug: hit.slug, prevStatus };
      }
      const today = todayStr();
      const entry = {
        slug: freeSlug(String(row.company || row.title || ''), apps), company: String(row.company ?? ''), title: String(row.title ?? ''), url: row.url,
        source: row.source ?? null, posting: idx, origin: 'job', created: today, status, updated: today,
        ...(status === 'applied' ? { sent: date } : {}), cv: null, have: [], committed: [],
      };
      attachMasterTo(entry);
      upsertApplication(entry); await pushTargets(pipeline);
      return { sync: true, state: st(), created: true, slug: entry.slug };
    }
    case 'app-add': {
      // An application Alp made that is not one of the desk's postings, or one typed in. Recorded with no CV.
      const f = fieldsOf(body, ['company', 'title', 'salary', 'terms', 'contactName', 'contactLink', 'note']);
      if (!f.company) throw fail(400, 'Company is required');
      if (!f.title) throw fail(400, 'Job title is required');
      const url = linkOf(body.url);
      const channel = body.channel === undefined || body.channel === null ? '' : String(body.channel);
      if (channel && !CHANNELS.includes(channel)) throw fail(400, `channel is one of ${CHANNELS.join(', ')}`);
      const status = body.status === undefined ? 'applied' : normalizeStatus(body.status);
      if (status !== 'applied' && status !== 'saved') throw fail(400, 'status is applied or saved');
      const date = dayOrToday(body.date);
      const apps = loadApplications();
      if (url) { const hit = apps.find((a) => a.url === url); if (hit) throw fail(409, `already recorded as ${hit.slug}`); }
      const rows = jobRows(); const i = url ? rows.findIndex((r) => r?.url === url) : -1;
      const today = todayStr();
      const entry = {
        slug: freeSlug(f.company, apps), company: f.company, title: f.title,
        ...(url ? { url } : {}), ...(i >= 0 ? { source: rows[i].source ?? null, posting: i + 1 } : {}),
        origin: 'manual', created: today, status, updated: today, ...(status === 'applied' ? { sent: date } : {}),
        ...(channel ? { channel } : {}), ...(f.salary ? { salary: { text: f.salary } } : {}), ...(f.terms ? { terms: f.terms } : {}),
        ...contactOf(f), ...(f.note ? { note: f.note } : {}), cv: null, have: [], committed: [],
      };
      if (body.attachMaster !== false) attachMasterTo(entry);   // the form's box is ticked by default; unticked records it with no CV
      upsertApplication(entry); await pushTargets(pipeline);
      return { sync: true, state: st(), created: true, slug: entry.slug };
    }
    case 'app-edit': {
      // Any application, recorded or tailored. An empty optional field is cleared; company and title cannot be emptied.
      const slug = String(body.slug || ''); if (!SLUG.test(slug)) throw fail(400, 'bad slug');
      const apps = loadApplications(); const a = apps.find((x) => x.slug === slug); if (!a) throw fail(404, 'no such application');
      const f = fieldsOf(body, ['company', 'title', 'terms', 'contactName', 'contactLink', 'note']);
      if (f.company !== undefined) { if (!f.company) throw fail(400, 'Company is required'); a.company = f.company; }
      if (f.title !== undefined) { if (!f.title) throw fail(400, 'Job title is required'); a.title = f.title; }
      if (body.url !== undefined) {
        const url = linkOf(body.url);
        if (url) {
          const hit = apps.find((x) => x !== a && x.url === url); if (hit) throw fail(409, `already recorded as ${hit.slug}`);
          a.url = url;
        } else delete a.url;
      }
      if (body.channel !== undefined) {
        const channel = body.channel === null ? '' : String(body.channel);
        if (channel && !CHANNELS.includes(channel)) throw fail(400, `channel is one of ${CHANNELS.join(', ')}`);
        if (channel) a.channel = channel; else delete a.channel;
      }
      if (body.sent !== undefined) { if (body.sent === null || body.sent === '') delete a.sent; else a.sent = dayOrToday(body.sent); }
      for (const k of ['terms', 'note']) if (f[k] !== undefined) { if (f[k]) a[k] = f[k]; else delete a[k]; }
      if (f.contactName !== undefined || f.contactLink !== undefined) {
        const c = { ...(a.contact ?? {}) };
        if (f.contactName !== undefined) { if (f.contactName) c.name = f.contactName; else delete c.name; }
        if (f.contactLink !== undefined) { if (f.contactLink) c.link = f.contactLink; else delete c.link; }
        if (c.name || c.link) a.contact = c; else delete a.contact;
      }
      // salary: an object {min, max, currency, text} from the drawer, or the plain text of the add/edit form.
      if (body.salary !== undefined) { const s = typeof body.salary === 'string' ? (body.salary.trim() ? cleanSalary({ text: body.salary }) : null) : cleanSalary(body.salary); if (s) a.salary = s; else delete a.salary; }
      if (body.contacts !== undefined) { const c = body.contacts === null ? [] : cleanContacts(body.contacts); if (c.length) a.contacts = c; else delete a.contacts; }
      if (body.addLog !== undefined) addLog(a, body.addLog);
      if (body.removeLog !== undefined) removeLog(a, body.removeLog);
      a.updated = todayStr();
      saveApplications(apps); await pushTargets(pipeline);
      return { sync: true, state: st() };
    }
    case 'app-unrecord': {
      // Undo a recording: only one with no CV of its own and nothing committed. Anything else is deleted from Applications.
      const slug = String(body.slug || ''); if (!SLUG.test(slug)) throw fail(400, 'bad slug');
      const a = loadApplications().find((x) => x.slug === slug); if (!a) throw fail(404, 'no such application');
      if (!a.origin || existsSync(path.join(P.cv, 'applications', `${slug}.tex`)) || (a.committed ?? []).length) throw fail(409, 'This application has its own CV or commitments; delete it from Applications instead');
      removeApplication(slug); await pushTargets(pipeline);
      return { sync: true, state: st() };
    }
    case 'app-archive': {
      // Out of the working list (and the game's targets) or back in. Closed statuses are archived without this.
      const slug = String(body.slug || ''); if (!SLUG.test(slug)) throw fail(400, 'bad slug');
      if (typeof body.archived !== 'boolean') throw fail(400, 'archived is true or false');
      const apps = loadApplications(); const a = apps.find((x) => x.slug === slug); if (!a) throw fail(404, 'no such application');
      if (body.archived) { if (!a.archived) { a.archived = true; a.archivedAt = todayStr(); } }
      else { delete a.archived; delete a.archivedAt; }
      saveApplications(apps); await pushTargets(pipeline);
      return { sync: true, state: st() };
    }
    case 'app-delete': {
      const slug = String(body.slug || ''); if (!SLUG.test(slug)) throw fail(400, 'bad slug');
      idle();
      const found = loadApplications().find((x) => x.slug === slug);
      if (found && !isArchived(found)) throw fail(409, 'archive it first');
      let a; try { a = removeApplication(slug); } catch (e) { throw Object.assign(e, { code: 404 }); }
      // Its CV goes with it only when asked, and only when no other application goes out with that file.
      const cv = cvOf(a);
      if (body.withCv && cv && !loadApplications().some((x) => cvOf(x) === cv) && existsSync(path.join(P.cv, 'applications', `${cv}.tex`))) deleteCv(pipeline, cv);
      await pushTargets(pipeline);
      return { sync: true, state: st() };
    }
    case 'cv-delete': {
      const slug = String(body.slug || ''); if (!SLUG.test(slug)) throw fail(400, 'bad slug');
      idle();
      try { deleteCv(pipeline, slug); } catch (e) { throw Object.assign(e, { code: 404 }); }
      return { sync: true, state: st() };
    }
    case 'cv-copy': {
      const from = String(body.from || ''); const to = String(body.to || '').trim();
      if (!SLUG.test(from)) throw fail(400, 'bad slug');
      if (!SLUG.test(to)) throw fail(400, 'the name must be lowercase letters, digits and dashes');
      idle();
      const dir = path.join(P.cv, 'applications');
      if (!existsSync(path.join(dir, `${from}.tex`))) throw fail(404, `no CV named ${from}`);
      if (existsSync(path.join(dir, `${to}.tex`))) throw fail(409, `a CV named ${to} already exists`);
      copyFileSync(path.join(dir, `${from}.tex`), path.join(dir, `${to}.tex`));
      return { sync: true, state: st() };
    }
    case 'block-new': {
      // A new experience or project block for the Profile tab; profile.yml points at it once it is filled in.
      idle();
      let r; try { r = newBlock(String(body.kind || ''), String(body.name || '').trim()); } catch (e) { throw Object.assign(e, { code: e.code || 400 }); }
      return { sync: true, state: st(), path: r.path };
    }
    case 'company': {
      // One record per employer. `key` names an existing company (from a posting, an application or a record);
      // without it the key comes from the name, which is how a company the scan never saw gets added.
      const name = String(body.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
      const key = body.key !== undefined ? String(body.key) : companyKey(name);
      if (!SLUG.test(key)) throw fail(400, 'give the company a name');
      const all = companies(); const cur = all[key] || {};
      if (name) cur.name = name;
      if (body.tracked !== undefined) { cur.tracked = !!body.tracked; if (cur.tracked) cur.muted = false; }
      if (body.muted !== undefined) { cur.muted = !!body.muted; if (cur.muted) cur.tracked = false; }
      for (const k of ['website', 'careers']) {
        if (body[k] === undefined) continue;
        let v = String(body[k]).trim().slice(0, 500);
        if (v && !/^https?:\/\//i.test(v)) v = `https://${v}`;
        if (v && !URL.canParse(v)) throw fail(400, `the ${k === 'careers' ? 'careers page' : 'website'} is not a link`);
        cur[k] = v;
      }
      if (body.note !== undefined) cur.note = String(body.note).slice(0, 4000);
      cur.updated = new Date().toISOString();
      // A record that says nothing is not kept: the company is still listed for as long as it has postings.
      if (!cur.tracked && !cur.muted && !cur.website && !cur.careers && !cur.note) delete all[key]; else all[key] = cur;
      saveCompanies(all);
      return { sync: true, state: st(), key };
    }
    case 'source-save': {
      // Add (no `name`) or change (`name` = the entry as loaded) one source. `section` may differ from where it is: a move.
      const section = String(body.section || ''); if (!SECTIONS.includes(section)) throw fail(400, 'section is job_boards or tracked_companies');
      idle();
      const entry = entryFromBody(body);
      const { doc } = readPortals(); const all = listEntries(doc);
      const cur = body.name !== undefined ? findSource(String(body.name)) : null;
      const others = all.filter((x) => x !== all.find((y) => cur && y.section === cur.section && y.index === cur.index)).map((x) => String(x.entry?.name ?? '').trim());
      const errs = checkEntry(entry, section, { others, providers: routes().providers.map((p) => p.id) });
      if (errs.length) throw fail(422, errs.join('\n'));
      if (!cur) sourceChange({ op: 'put', section, entry }, body.base);
      else {
        sourceChange({ op: 'put', section: cur.section, index: cur.index, entry }, body.base);
        if (cur.section !== section) sourceChange({ op: 'move', section: cur.section, index: cur.index });
      }
      return { sync: true, state: st(), name: entry.name };
    }
    case 'source-toggle': {
      idle();
      const cur = findSource(String(body.name ?? ''));
      sourceChange({ op: 'put', section: cur.section, index: cur.index, entry: { ...cur.entry, enabled: !!body.enabled } }, body.base);
      return { sync: true, state: st() };
    }
    case 'source-delete': {
      idle();
      const cur = findSource(String(body.name ?? ''));
      sourceChange({ op: 'delete', section: cur.section, index: cur.index }, body.base);
      return { sync: true, state: st() };
    }
    case 'source-route': {
      // Which provider a form's entry would go to, before it is saved. No network.
      const entry = entryFromBody({ entry: { ...body.entry, name: body.entry?.name || 'new source' }, extra: body.extra });
      return { sync: true, route: routeOne(entry) };
    }
    case 'source-probe': {
      // Fetch one source the way the scan would, without changing the scan (jobscan/probe.mjs). A saved entry by
      // name, or the form's entry as typed (on stdin, never in argv).
      if (body.entry) {
        const entry = entryFromBody(body);
        const errs = checkEntry(entry, SECTIONS.includes(body.section) ? body.section : 'tracked_companies', { providers: routes().providers.map((p) => p.id) });
        if (errs.length) throw fail(422, errs.join('\n'));
        return run(`Test ${entry.name}`, [{ ...node(P.jobscan, 'probe.mjs', '--stdin'), stdin: JSON.stringify(entry) }]);
      }
      const { entry } = findSource(String(body.name ?? ''));
      return run(`Test ${entry.name}`, [{ ...node(P.jobscan, 'probe.mjs', entry.name), optional: true }]);
    }
    case 'source-detect': {
      // detect-ats.mjs: which ATS a careers page runs on, by its URL or by what the page embeds.
      let u; try { u = new URL(String(body.url || '').trim()); } catch { throw fail(400, 'that is not a link'); }
      if (!/^https?:$/.test(u.protocol) || u.href.length > 2000) throw fail(400, 'the link must be http(s)');
      return run(`Detect the ATS behind ${u.hostname}`, [{ ...node(P.jobscan, 'detect-ats.mjs', u.href), optional: true }]);
    }
    case 'shortlist-bulk': {
      // Hide (or unhide) a set of postings at once: every posting of one company, and its undo.
      const keys = Array.isArray(body.keys) ? body.keys.map(String) : []; if (!keys.length || keys.length > 2000 || !keys.every((k) => /^[0-9a-f]{16}$/.test(k))) throw fail(400, 'bad keys');
      const sl = shortlist(); const now = new Date().toISOString();
      for (const key of keys) { const cur = sl[key] || {}; cur.hidden = !!body.hidden; cur.updated = now; if (!cur.wanted && !cur.hidden && !cur.note) delete sl[key]; else sl[key] = cur; }
      saveShortlist(sl);
      return { sync: true, state: st() };
    }
    case 'app-record': {
      // MINIMAL stand-in for integration/record-an-application-in-one-click-f: same name and payload ({ idx, status: applied|saved }); that branch's fuller version replaces this one.
      const idx = body.idx; if (!Number.isInteger(idx) || idx < 1) throw fail(400, 'bad idx');
      const status = normalizeStatus(body.status); if (status !== 'applied' && status !== 'saved') throw fail(400, 'status is applied or saved');
      const row = readJson(path.join(P.jobscan, 'data', 'jobs.json'), { jobs: [] }).jobs[idx - 1]; if (!row?.url) throw fail(404, `no posting #${idx}`);
      const apps = loadApplications(); const hit = apps.find((a) => postingKey(a.url) === postingKey(row.url));
      if (hit) {
        const prevStatus = hit.status;
        if (status === 'saved' || prevStatus !== 'saved') return { sync: true, state: st(), created: false, unchanged: true, slug: hit.slug, prevStatus };
        touchStatus(hit, 'applied'); saveApplications(apps); await pushTargets(pipeline);
        return { sync: true, state: st(), created: false, slug: hit.slug, prevStatus };
      }
      const today = todayStr();
      apps.unshift({ slug: triageSlug(row.company || row.title, apps), company: String(row.company ?? ''), title: String(row.title ?? ''), url: row.url, source: row.source ?? null, posting: idx, origin: 'job', created: today, status, updated: today, ...(status === 'applied' ? { sent: today } : {}), cv: null, have: [], committed: [] });
      saveApplications(apps); await pushTargets(pipeline);
      return { sync: true, state: st(), created: true, slug: apps[0].slug };
    }
    case 'app-unrecord': {
      // Same stand-in contract: take back a recording that has no CV file of its own and no commitments.
      const slug = String(body.slug || ''); if (!SLUG.test(slug)) throw fail(400, 'bad slug');
      const a = loadApplications().find((x) => x.slug === slug); if (!a) throw fail(404, 'no such application');
      if (!a.origin || existsSync(path.join(P.cv, 'applications', `${slug}.tex`)) || (a.committed ?? []).length) throw fail(409, 'This application has its own CV or commitments; delete it from Applications instead');
      removeApplication(slug); await pushTargets(pipeline);
      return { sync: true, state: st() };
    }
    case 'shortlist': {
      const key = String(body.key || ''); if (!/^[0-9a-f]{16}$/.test(key)) throw Object.assign(new Error('bad key'), { code: 400 });
      const sl = shortlist(); const cur = sl[key] || {};
      if (body.wanted !== undefined) cur.wanted = !!body.wanted;
      if (body.hidden !== undefined) cur.hidden = !!body.hidden;
      if (body.note !== undefined) cur.note = String(body.note).slice(0, 2000);
      cur.updated = new Date().toISOString();
      if (!cur.wanted && !cur.hidden && !cur.note) delete sl[key]; else sl[key] = cur;
      saveShortlist(sl);
      return { sync: true, state: st() };
    }
    default: throw Object.assign(new Error(`unknown action ${t}`), { code: 400 });
  }
}

// ───────────────────────────── request guard + auth ─────────────────────────────
// Behind a TLS proxy (Railway) the socket is plain http: X-Forwarded-Proto/-For are believed only when TRUST_PROXY=1
// (default: on when Railway's variables are present, off otherwise, so a local desk cannot be spoofed with a header).
const TRUST_PROXY = process.env.TRUST_PROXY != null ? /^(1|true|yes)$/i.test(process.env.TRUST_PROXY) : !!(process.env.RAILWAY_PUBLIC_DOMAIN || process.env.RAILWAY_ENVIRONMENT || process.env.RAILWAY_ENVIRONMENT_NAME);
const isTls = (req) => !!req.socket.encrypted || (TRUST_PROXY && String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase() === 'https');
const clientIp = (req) => { if (TRUST_PROXY) { const f = String(req.headers['x-forwarded-for'] || '').split(',').map((x) => x.trim()).filter(Boolean); if (f.length) return f[f.length - 1]; } return req.socket.remoteAddress || '?'; };

// Host allowlist (DNS rebinding): localhost names on our port, RAILWAY_PUBLIC_DOMAIN and DESK_ALLOWED_HOSTS (comma list; "host" any port, "host:port" exact; "*" turns the check off).
const ALLOWED_HOSTS = [...String(process.env.DESK_ALLOWED_HOSTS || '').split(','), process.env.RAILWAY_PUBLIC_DOMAIN || '', 'healthcheck.railway.app'].map((h) => h.trim().toLowerCase()).filter(Boolean);
const hostAllowed = (host) => {
  host = String(host || '').toLowerCase(); if (!host) return false;
  if (ALLOWED_HOSTS.includes('*')) return true;
  const m = /^(\[[^\]]+\]|[^:]+)(?::(\d+))?$/.exec(host); if (!m) return false;
  if (['localhost', '127.0.0.1', '[::1]'].includes(m[1])) return Number(m[2] || 80) === PORT || ALLOWED_HOSTS.includes(host);
  return ALLOWED_HOSTS.includes(host) || ALLOWED_HOSTS.includes(m[1]);
};
const originHost = (v) => { try { return new URL(v).host; } catch { return null; } };
const isJsonReq = (req) => /^application\/json\s*(;|$)/i.test(req.headers['content-type'] || '');
const JSON_ROUTES = new Set(['/api/login', '/api/logout', '/api/action', '/api/sync', '/api/autopilot']);
// Mutating routes: Origin (or Referer) must be an allowed host when the client sent one (a browser always does cross-site; curl and
// node clients such as sync.mjs send none). JSON routes must say application/json; the rest (text and PDF uploads) must carry
// x-desk, a header a foreign page cannot send without a CORS preflight, which the desk never grants.
function mutationBlocked(req, url) {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return null;
  const o = req.headers.origin, r = req.headers.referer;
  if (o !== undefined) { if (o === 'null' || !hostAllowed(originHost(o))) return 'origin not allowed'; }
  else if (r && !hostAllowed(originHost(r))) return 'referer not allowed';
  if (url.pathname === '/mcp') return null;
  if (JSON_ROUTES.has(url.pathname)) return isJsonReq(req) ? null : 'Content-Type: application/json required';
  return req.headers['x-desk'] ? null : 'x-desk header required';
}

// Sessions: server-side expiry, idle and absolute. Lost on restart (log in again).
const SESSION_IDLE_MS = Number(process.env.DESK_SESSION_IDLE_HOURS || 24 * 7) * 3600e3;
const SESSION_MAX_MS = Number(process.env.DESK_SESSION_MAX_DAYS || 30) * 86400e3;
const sessions = new Map();   // token → { born, last }
const cookieTok = (req) => (/(?:^|;\s*)dash=([0-9a-f]{64})/.exec(req.headers.cookie || '') || [])[1];
function authed(req) {
  if (!PASSPHRASE) return true;
  const tok = cookieTok(req), ss = tok && sessions.get(tok); if (!ss) return false;
  const now = Date.now();
  if (now - ss.born > SESSION_MAX_MS || now - ss.last > SESSION_IDLE_MS) { sessions.delete(tok); return false; }
  ss.last = now; return true;
}
setInterval(() => { const now = Date.now(); for (const [t, ss] of sessions) if (now - ss.born > SESSION_MAX_MS || now - ss.last > SESSION_IDLE_MS) sessions.delete(t); }, 600e3).unref();
const cookie = (req, val, maxAge) => `dash=${val}; Path=/; HttpOnly; SameSite=Strict${isTls(req) ? '; Secure' : ''}; Max-Age=${maxAge}`;

// Login throttle, in memory per client IP: 10 failures in 15 minutes lock that IP out for the rest of the window.
const FAILS = new Map(), FAIL_MAX = 10, FAIL_WINDOW = 15 * 60e3;
const lockedFor = (ip) => { const f = FAILS.get(ip); if (!f) return 0; if (Date.now() - f.first > FAIL_WINDOW) { FAILS.delete(ip); return 0; } return f.n >= FAIL_MAX ? Math.ceil((f.first + FAIL_WINDOW - Date.now()) / 1000) : 0; };
const noteFail = (ip) => { const f = FAILS.get(ip); if (!f || Date.now() - f.first > FAIL_WINDOW) FAILS.set(ip, { n: 1, first: Date.now() }); else f.n++; if (FAILS.size > 5000) for (const [k, v] of FAILS) if (Date.now() - v.first > FAIL_WINDOW) FAILS.delete(k); };
function safeEq(a, b) { const x = Buffer.from(String(a)); const y = Buffer.from(String(b)); return x.length === y.length && timingSafeEqual(x, y); }

// ───────────────────────────── MCP (dashboard/mcp.mjs) ─────────────────────────────
const autopilot = createAutopilot({ repo: path.resolve(ROOT, '..'), json, readBody });
const mcp = createMcp({ state, action, P, wait, version: VERSION.short, autopilot: { summary: autopilot.summary } });
async function mcpRoute(req, res, url) {
  // Origin/Referer were checked with the other mutating routes (mutationBlocked); a bearer client sends none.
  if (req.method === 'POST' && !isJsonReq(req)) return json(res, 415, { error: 'Content-Type: application/json required' });
  if (MCP_TOKEN) {
    const m = /^Bearer\s+(.+)$/i.exec(req.headers.authorization || '');
    if (!m || !safeEq(m[1].trim(), MCP_TOKEN)) { res.setHeader('www-authenticate', 'Bearer realm="desk"'); return json(res, 401, { error: 'Authorization: Bearer <desk passphrase> required' }); }
  }
  if (req.method !== 'POST') { res.setHeader('allow', 'POST'); return json(res, 405, { error: 'POST JSON-RPC messages here; this server keeps no sessions and sends no streams' }); }
  let msg; try { msg = JSON.parse(await readBody(req, 4e6)); } catch { return json(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } }); }
  const out = Array.isArray(msg) ? (await Promise.all(msg.map(mcp))).filter(Boolean) : await mcp(msg);
  if (out === null || (Array.isArray(out) && !out.length)) { res.writeHead(202); return res.end(); }
  return json(res, 200, out);
}

// ───────────────────────────── server ─────────────────────────────
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  try {
    if (!hostAllowed(req.headers.host)) return json(res, 421, { error: `host not allowed; set DESK_ALLOWED_HOSTS to include ${req.headers.host || '(none)'}` });
    const blocked = mutationBlocked(req, url); if (blocked) return json(res, 403, { error: blocked });
    if (url.pathname === '/api/login' && req.method === 'POST') {
      const ip = clientIp(req), wait = lockedFor(ip);
      if (wait) { res.setHeader('retry-after', String(wait)); return json(res, 429, { error: `too many failed logins; try again in ${Math.ceil(wait / 60)} min` }); }
      let body; try { body = JSON.parse(await readBody(req, 1e4) || '{}'); } catch { return json(res, 400, { error: 'bad JSON' }); }
      if (!PASSPHRASE || typeof body.passphrase !== 'string' || !safeEq(body.passphrase, PASSPHRASE)) { noteFail(ip); return json(res, 401, { error: 'wrong passphrase' }); }
      FAILS.delete(ip);
      const tok = randomBytes(32).toString('hex'); sessions.set(tok, { born: Date.now(), last: Date.now() });
      res.setHeader('set-cookie', cookie(req, tok, Math.floor(SESSION_MAX_MS / 1000)));
      return json(res, 200, { ok: true });
    }
    if (url.pathname === '/api/logout' && req.method === 'POST') {
      const tok = cookieTok(req); if (tok) sessions.delete(tok);
      res.setHeader('set-cookie', cookie(req, '', 0));
      return json(res, 200, { ok: true });
    }
    // Whether this desk has a login at all, so the page knows to show Log out.
    if (url.pathname === '/api/session') return json(res, 200, { passphrase: !!PASSPHRASE, authed: authed(req) });
    // No login: a commit hash is all it says, and `sync.mjs status` and a plain curl can ask after a deploy.
    if (url.pathname === '/api/version') return json(res, 200, VERSION);
    if (url.pathname === '/mcp') return mcpRoute(req, res, url);
    // The calendar feed: a session, the feed token, or the MCP bearer. Open when there is no passphrase (authed says so).
    if (url.pathname === '/calendar.ics') {
      const bearer = /^Bearer\s+(.+)$/i.exec(req.headers.authorization || '');
      const ok = authed(req) || (FEED_TOKEN && safeEq(url.searchParams.get('token') || '', FEED_TOKEN)) || (MCP_TOKEN && bearer && safeEq(bearer[1].trim(), MCP_TOKEN));
      if (!ok) return text(res, 401, 'Open the calendar link from the desk (state.icsPath).');
      res.writeHead(200, { 'content-type': 'text/calendar; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(buildIcs(loadApplications(), { today: todayStr(), host: req.headers.host || '' }));
    }
    if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/pdf/')) {
      if (!authed(req)) return json(res, 401, { error: 'login required', needsPassphrase: true });
    }
    if (url.pathname === '/api/state') return json(res, 200, state());
    if (url.pathname === '/api/autopilot' || url.pathname.startsWith('/api/autopilot/')) return autopilot.route(req, res, url);   // the Autopilot tab: status, feed, screenshots, controls (dashboard/autopilot.mjs)
    // The master CV: the PDF every application goes out with unless a tailored one exists. Raw PDF bytes in, max 4MB.
    if (url.pathname === '/api/master-cv') {
      if (req.method === 'GET') return json(res, 200, masterInfo());
      if (req.method === 'PUT') {
        try { idle(); } catch (e) { return json(res, e.code || 409, { error: e.message }); }
        let buf; try { buf = await readBytes(req, 4 * 1024 * 1024); } catch (e) { return json(res, e.code || 400, { error: e.message }); }
        if (buf.subarray(0, 5).toString('latin1') !== '%PDF-') return json(res, 400, { error: 'not a PDF: the file must start with %PDF-' });
        const f = masterPath(pipeline); mkdirSync(path.dirname(f), { recursive: true }); writeFileSync(f, buf);
        const m = masterInfo(); return json(res, 200, { ok: true, size: m.size, updated: m.updated });
      }
    }
    if (url.pathname === '/api/stats') return json(res, 200, computeStats(loadApplications(), { jobs: state().jobs, today: todayStr(), postingKey }));
    // The game's beaten hearings (lib/brennt.mjs fetchHearings), for the Applications and Learning tabs. Only a
    // display: the promote action asks the game again through promote.mjs and trusts nothing the page sends.
    if (url.pathname === '/api/hearings') {
      try { const h = await fetchHearings(); return json(res, 200, { ok: true, fetchedAt: new Date().toISOString(), progressUpdatedAt: h.progressUpdatedAt ?? null, tiers: h.tiers.map((t) => ({ id: String(t.id), name: String(t.name ?? t.id), beaten: !!t.beaten, beatenAt: t.beatenAt ?? null })) }); }
      catch (e) { return json(res, 200, { ok: false, error: e.message }); }
    }
    if (url.pathname === '/api/log') { if (!running) return json(res, 200, { running: null }); const from = Number(url.searchParams.get('from') || 0); return json(res, 200, { running: { id: running.id, label: running.label, done: running.done, ok: running.ok, startedAt: running.startedAt }, lines: running.log.slice(from), next: running.log.length }); }
    if (url.pathname === '/api/jd') {
      const key = url.searchParams.get('key') || ''; if (!/^[0-9a-f]{16}$/.test(key)) return json(res, 400, { error: 'bad key' });
      const f = path.join(P.jobscan, 'data', 'jd', `${key}.json`); if (!existsSync(f)) return json(res, 404, { error: 'not fetched yet' });
      const d = readJson(f, {}); return json(res, 200, { status: d.status, title: d.title, method: d.method, fetchedAt: d.fetchedAt, text: d.text || '' });
    }
    if (url.pathname === '/api/tex') {
      const slug = url.searchParams.get('slug') || ''; if (!SLUG.test(slug)) return json(res, 400, { error: 'bad slug' });
      const f = path.join(P.cv, 'applications', `${slug}.tex`);
      if (req.method === 'GET') { if (!existsSync(f)) return json(res, 404, { error: 'no such file' }); const t = readFileSync(f, 'utf8'); return json(res, 200, { slug, text: t, hash: hashOf(t) }); }
      if (req.method === 'PUT') {
        const body = await readBody(req); if (!existsSync(f)) return json(res, 404, { error: 'no such file; generate it first' });
        // x-base: the hash the page read. Another writer since (Claude through /mcp) is not overwritten unasked.
        const base = req.headers['x-base']; const cur = hashOf(readFileSync(f, 'utf8'));
        if (base && base !== cur) return json(res, 409, { error: `${slug}.tex was changed since you opened it`, conflict: true });
        writeFileSync(f, body); return json(res, 200, { ok: true, saved: new Date().toISOString(), hash: hashOf(body) });
      }
    }
    // The Profile tab: profile.yml and the cv/content blocks, read and written through lib/desk-files.mjs.
    if (url.pathname === '/api/file') {
      const rel = url.searchParams.get('path') || '';
      try {
        if (req.method === 'GET') return json(res, 200, readFile(rel));
        if (req.method === 'PUT') {
          if (!['profile', 'block', 'portals', 'filters'].includes(readFile(rel).kind)) return json(res, 400, { error: `${rel} is not edited here` });
          idle();
          return json(res, 200, { ok: true, saved: new Date().toISOString(), ...writeFile(rel, await readBody(req), { base: req.headers['x-base'] || undefined }) });
        }
      } catch (e) { return json(res, e.code || 500, { error: e.message, conflict: e.conflict || undefined, warnings: e.warnings }); }
    }
    if (url.pathname === '/api/action' && req.method === 'POST') {
      const body = JSON.parse(await readBody(req) || '{}');
      try { const r = await action(body); return json(res, 200, r.sync ? r : { started: { id: r.id, label: r.label } }); }
      catch (e) { return json(res, e.code || 500, { error: e.message }); }
    }
    // State exchange with a PC (profile/sync.mjs): the files in deploy/state-paths.txt, text plus the frozen PDFs in cv/sent.
    if (url.pathname === '/api/sync') {
      if (req.method === 'GET') return json(res, 200, bundle());
      if (req.method === 'PUT') {
        if (running && !running.done) return json(res, 409, { error: `busy: ${running.label}` });
        let b; try { b = JSON.parse(await readBody(req, 64e6)); } catch (e) { return json(res, 400, { error: e.message }); }
        try { const written = unbundle(b); return json(res, 200, { ok: true, written: written.length }); }
        catch (e) { return json(res, 400, { error: e.message }); }
      }
    }
    const frozen = /^\/pdf\/sent\/([a-z0-9][a-z0-9-]{0,47}-\d{4}-\d{2}-\d{2})\.pdf$/.exec(url.pathname);
    if (frozen) {
      const f = path.join(P.cv, 'sent', `${frozen[1]}.pdf`); if (!existsSync(f)) return text(res, 404, 'no such sent PDF here');
      res.writeHead(200, { 'content-type': 'application/pdf', 'cache-control': 'no-store', 'content-disposition': `inline; filename="${frozen[1]}.pdf"` }); return res.end(readFileSync(f));
    }
    if (url.pathname === '/pdf/master.pdf') {
      const f = masterPath(pipeline); if (!existsSync(f)) return text(res, 404, 'no master CV yet; upload one');
      res.writeHead(200, { 'content-type': 'application/pdf', 'cache-control': 'no-store', 'content-disposition': 'inline; filename="master-cv.pdf"' }); return res.end(readFileSync(f));
    }
    if (url.pathname.startsWith('/pdf/')) {
      const slug = url.pathname.slice(5).replace(/\.pdf$/, ''); if (!SLUG.test(slug)) return text(res, 400, 'bad slug');
      const f = path.join(P.cv, 'out', `${slug}.pdf`); if (!existsSync(f)) return text(res, 404, 'no PDF yet; build it first');
      res.writeHead(200, { 'content-type': 'application/pdf', 'cache-control': 'no-store', 'content-disposition': `inline; filename="${slug}.pdf"` }); return res.end(readFileSync(f));
    }
    // static
    let rel = url.pathname === '/' ? '/index.html' : url.pathname;
    const f = path.normalize(path.join(PUBLIC, rel));
    if (!f.startsWith(PUBLIC) || !existsSync(f) || statSync(f).isDirectory()) return text(res, 404, 'not found');
    res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-cache' }); return res.end(readFileSync(f));
  } catch (e) {
    return json(res, 500, { error: e.message });
  }
});

mkdirSync(OUT_DIR, { recursive: true });
// applications.yml lives on the desk volume, not in git: bring it to the current status model on every start (idempotent).
try { const n = migrateApplicationsFile(); if (n) console.log(`migrated ${n} application(s) to the tracker statuses and history`); } catch (e) { console.error(`applications migration failed: ${e.message}`); }
server.listen(PORT, HOST, () => console.log(`dashboard on http://${HOST}:${PORT}  (${DESK_MODE}, passphrase ${PASSPHRASE ? 'on' : 'off: localhost only'})`));

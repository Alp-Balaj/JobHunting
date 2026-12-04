#!/usr/bin/env node
/**
 * autopilot/run.mjs — the unattended loop: scan -> fetch descriptions -> score fit -> apply above the threshold -> record.
 *
 *   node run.mjs                 # cycles forever, every interval_minutes (config.yml)
 *   node run.mjs --once          # one cycle
 *   node run.mjs --no-scan       # reuse the last data/jobs.json (no network scan)
 *   node run.mjs --interval 30   # minutes between cycles
 *   node run.mjs --dry-run       # force dry-run whatever config.yml says
 *
 * Live submission happens only when config.yml says `dry_run: false`. Create autopilot/STOP to stop at the next step.
 */
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { loadPipeline, loadJobs, urlKey, companyKey } from '../profile/lib/common.mjs';
import { loadApplications, postingKey } from '../profile/lib/applications.mjs';
import { DIR, JOBSCAN, MASTER_CV, STOP, loadConfig, loadAnswers, answersHash, log, readLog, loadState, saveState, ensureDirs, checkStop, sleep, todayStr } from './lib/common.mjs';
import { scoreJob } from './lib/fit.mjs';
import { submitterFor, applyTo } from './submitters/index.mjs';
import { recordApplied } from './lib/record.mjs';

const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };

const node = (cwd, ...a) => execFileSync(process.execPath, a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64e6 });
const say = (s) => console.log(s);
const rand = ([lo, hi]) => (lo + Math.random() * Math.max(0, hi - lo)) * 1000;
async function wait(ms) { for (let t = 0; t < ms; t += 1000) { checkStop(); await sleep(Math.min(1000, ms - t)); } }

function blocked(e, cfg, hash) {
  if (!e) return false;
  if (['submitted', 'unconfirmed', 'gone'].includes(e.status)) return true;
  if (e.status === 'needs-you') return e.answers === hash;     // retried once answers.yml changes
  if (e.status === 'dry-run') return cfg.dry_run && e.answers === hash;
  if (e.status === 'error') return (e.tries ?? 1) >= 3;
  return false;
}

async function cycle(cfg) {
  checkStop();
  const answers = loadAnswers(); const hash = answersHash();
  const pipeline = loadPipeline();
  if (!existsSync(MASTER_CV)) { say(`no master CV at ${MASTER_CV}: nothing can be submitted`); log('cycle-abort', { reason: 'no master CV' }); return; }

  // 1. scan
  if (cfg.scan && !flag('--no-scan')) {
    say('▸ scanning…');
    try { node(JOBSCAN, 'scan.mjs'); } catch (e) { say(`  scan failed (${String(e.message).split('\n')[0]}); using the last scan`); log('scan-error', { error: String(e.message).slice(0, 200) }); }
  }
  checkStop();
  let { scan, jd } = loadJobs(pipeline);
  const eligible = (j) => cfg.eligibility.includes(j.eligibility) && cfg.apply.includes(j.apply);
  const pick = () => scan.jobs.map((job, i) => ({ job, idx: i + 1 })).filter(({ job }) => eligible(job));

  // 2. descriptions for eligible rows that have none
  const state = loadState();
  const need = pick().filter(({ job }) => !jd.get(urlKey(job.url))?.text && !blocked(state[urlKey(job.url)], cfg, hash)).slice(0, cfg.fetch_limit);
  if (need.length) {
    say(`▸ fetching ${need.length} description(s)…`);
    try { node(JOBSCAN, 'fetch-jd.mjs', '--ids', need.map((n) => n.idx).join(',')); ({ scan, jd } = loadJobs(pipeline)); } catch (e) { say(`  fetch failed: ${String(e.message).split('\n')[0]}`); log('fetch-error', { error: String(e.message).slice(0, 200) }); }
  }
  checkStop();

  // 3. score
  const apps = loadApplications();
  const doneUrls = new Set(apps.map((a) => postingKey(a.url)));
  const doneCompanies = new Map();
  for (const a of apps) { const k = companyKey(a.company); if (k) doneCompanies.set(k, (doneCompanies.get(k) ?? 0) + 1); }
  const rows = pick().map(({ job, idx }) => ({ job, idx, key: urlKey(job.url), fit: scoreJob(job, jd.get(urlKey(job.url)), cfg.weights) }));
  rows.sort((a, b) => b.fit.score - a.fit.score);
  say(`▸ ${rows.length} eligible-remote posting(s); threshold ${cfg.threshold}; ${cfg.dry_run ? 'DRY-RUN' : 'LIVE'}`);

  const today = todayStr();
  const usedToday = () => readLog().filter((e) => (cfg.dry_run ? ['submitted', 'unconfirmed', 'dry-run'] : ['submitted', 'unconfirmed']).includes(e.event) && e.ts && todayStr(new Date(e.ts)) === today).length;
  const cycleCompanies = new Map();
  const counts = { submitted: 0, 'dry-run': 0, 'needs-you': 0, skipped: 0, error: 0, unconfirmed: 0 };
  let browser = null; let first = true;

  const decide = (r, decision, reason, extra = {}) => {
    say(`  ${r.fit.score.toFixed(2)}  ${decision.padEnd(9)} ${r.job.company} — ${r.job.title}${reason ? `  (${reason})` : ''}`);
    return { decision, reason, extra };
  };
  const remember = (r, status, reason, extra = {}) => {
    const prev = state[r.key];
    state[r.key] = { status, reason, at: new Date().toISOString(), answers: hash, company: r.job.company, url: r.job.url, ...(status === 'error' ? { tries: (prev?.status === 'error' ? prev.tries ?? 1 : 0) + 1 } : {}), ...extra };
    saveState(state);
  };

  try {
    for (const r of rows) {
      checkStop();
      const { job, key, fit } = r;
      const base = { key, company: job.company, title: job.title, url: job.url, score: fit.score, parts: fit.parts };
      const ck = companyKey(job.company);
      if (doneUrls.has(postingKey(job.url)) || (ck && doneCompanies.has(ck) && (doneCompanies.get(ck) ?? 0) >= cfg.max_per_company)) {
        decide(r, 'skip', 'already applied (applications.yml / company cap)'); continue;
      }
      if (blocked(state[key], cfg, hash)) { decide(r, 'skip', `already ${state[key].status}`); continue; }
      if (fit.score < cfg.threshold) {
        decide(r, 'skip', fit.why);
        if (state[key]?.status !== 'skipped' || state[key].score !== fit.score) { log('skipped', { ...base, reason: fit.why }); remember(r, 'skipped', fit.why, { score: fit.score }); counts.skipped++; }
        continue;
      }
      if ((cycleCompanies.get(ck) ?? 0) >= cfg.max_per_company) { decide(r, 'skip', 'company cap this cycle'); continue; }
      if (usedToday() >= cfg.max_per_day) { decide(r, 'skip', `daily cap ${cfg.max_per_day} reached`); log('cap', { ...base, reason: 'max_per_day' }); continue; }

      const ats = submitterFor(job);
      if (!ats) {
        const reason = `no submitter for ${new URL(job.url).hostname}: apply by hand`;
        decide(r, 'needs-you', reason); log('needs-you', { ...base, reason }); remember(r, 'needs-you', reason); counts['needs-you']++; continue;
      }
      if (!first) { await wait(cfg.dry_run ? 2000 : rand(cfg.delay_seconds)); }
      first = false;
      browser ??= await chromium.launch({ headless: cfg.headless !== false });
      const res = await applyTo(browser, ats, job, { config: cfg, answers, key });
      decide(r, res.outcome === 'dry-run' ? 'dry-run' : res.outcome, `${ats.name}: ${res.reason}`);
      log(res.outcome, { ...base, ats: ats.name, reason: res.reason, screenshot: res.screenshot, ...(res.missing ? { missing: res.missing } : {}) });
      if (res.outcome === 'submitted') {
        const have = []; // no skills are claimed or committed: the master CV goes out as it is
        remember(r, 'submitted', res.reason); // first: a crash below must never lead to a re-apply
        try { const slug = recordApplied(job, r.idx, fit, have); remember(r, 'submitted', res.reason, { slug }); }
        catch (e) { say(`  could not record in applications.yml: ${e.message}`); log('record-error', { ...base, error: String(e.message).slice(0, 200) }); }
        doneUrls.add(postingKey(job.url)); doneCompanies.set(ck, (doneCompanies.get(ck) ?? 0) + 1);
      } else if (res.outcome === 'gone') remember(r, 'gone', res.reason);
      else remember(r, res.outcome, res.reason);
      cycleCompanies.set(ck, (cycleCompanies.get(ck) ?? 0) + 1);
      counts[res.outcome] = (counts[res.outcome] ?? 0) + 1;
    }
  } finally {
    await browser?.close().catch(() => {});
  }
  log('cycle', { ...counts, eligible: rows.length, dry_run: cfg.dry_run });
  say(`▸ cycle done: ${Object.entries(counts).map(([k, v]) => `${v} ${k}`).join(', ')}`);
}

const cfg = loadConfig();
if (flag('--dry-run')) cfg.dry_run = true;
if (opt('--interval')) cfg.interval_minutes = Number(opt('--interval'));
ensureDirs();
if (existsSync(STOP)) { console.error(`autopilot/STOP exists: remove it to run.`); process.exit(1); }
try {
  for (;;) {
    await cycle(cfg);
    if (flag('--once')) break;
    say(`▸ next cycle in ${cfg.interval_minutes} min (create autopilot/STOP to stop)`);
    await wait(cfg.interval_minutes * 60_000);
  }
} catch (e) {
  if (e.name === 'StopError') { log('stopped', { reason: 'STOP file' }); say('▸ stopped: autopilot/STOP found'); process.exit(0); }
  log('fatal', { error: String(e.stack ?? e).slice(0, 500) });
  console.error(e); process.exit(1);
}

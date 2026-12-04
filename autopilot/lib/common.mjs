// Shared plumbing: paths, config, the append-only log, per-job state, kill switch.
import { readFileSync, writeFileSync, appendFileSync, existsSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as yaml from 'js-yaml';

export const DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const REPO = path.resolve(DIR, '..');
export const JOBSCAN = path.join(REPO, 'Job-Scan-App', 'jobscan');
export const MASTER_CV = path.join(REPO, 'cv', 'master', 'master-cv.pdf');
export const LOG = path.join(DIR, 'log.jsonl');
export const STATE = path.join(DIR, 'state.json');
// In the desk container the kill switch lives on the volume (a symlinked file that is created and deleted at runtime would not work).
export const STOP = process.env.DESK_MODE === 'cloud' && process.env.DATA_DIR ? path.join(process.env.DATA_DIR, 'autopilot', 'STOP') : path.join(DIR, 'STOP');
export const SCREENS = path.join(DIR, 'screens');

export const todayStr = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const stopped = () => existsSync(STOP);
export class StopError extends Error { constructor() { super('STOP file present'); this.name = 'StopError'; } }
/** Kill switch: call at every step. Throws when autopilot/STOP exists. */
export const checkStop = () => { if (stopped()) throw new StopError(); };

const DEFAULTS = {
  dry_run: true, interval_minutes: 60, threshold: 0.75, max_per_day: 10, max_per_company: 1, delay_seconds: [45, 120],
  eligibility: ['eligible'], apply: ['home-remote', 'open'], weights: { skills: 0.55, stack: 0.25, eligibility: 0.2 },
  scan: true, fetch_limit: 40, headless: true, form_timeout_seconds: 60,
};
export function loadConfig() {
  const f = path.join(DIR, 'config.yml');
  const c = { ...DEFAULTS, ...(existsSync(f) ? yaml.load(readFileSync(f, 'utf8')) ?? {} : {}) };
  c.dry_run = c.dry_run !== false; // anything but an explicit `false` is a dry-run
  return c;
}
export const loadAnswers = () => {
  const f = path.join(DIR, 'answers.yml');
  const a = existsSync(f) ? yaml.load(readFileSync(f, 'utf8')) ?? {} : {};
  // Identity defaults come from profile/profile.yml (candidate:); answers.yml overrides them.
  const pf = path.join(REPO, 'profile', 'profile.yml');
  const cand = existsSync(pf) ? yaml.load(readFileSync(pf, 'utf8'))?.candidate ?? {} : {};
  const [first, ...rest] = String(cand.name ?? '').split(/\s+/);
  const gh = String(cand.github ?? '').replace(/^.*github\.com\//, '');
  const base = { first_name: first, last_name: rest.join(' '), email: cand.email, phone: cand.phone, github: gh ? `https://github.com/${gh}` : undefined };
  const identity = { ...base };
  for (const [k, v] of Object.entries(a.identity ?? {})) if (v !== '' && v != null) identity[k] = v;
  return { identity, standard: a.standard ?? {}, custom: Array.isArray(a.custom) ? a.custom : [] };
};
export const answersHash = () => existsSync(path.join(DIR, 'answers.yml'))
  ? createHash('sha1').update(readFileSync(path.join(DIR, 'answers.yml'))).digest('hex').slice(0, 10) : '';

/** Append one JSON line. The log is never rewritten. */
export function log(event, data = {}) {
  appendFileSync(LOG, JSON.stringify({ ts: new Date().toISOString(), event, ...data }) + '\n');
}
export function readLog() {
  if (!existsSync(LOG)) return [];
  return readFileSync(LOG, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}

/** state.json: job key -> { status: needs-you|unconfirmed|submitted|dry-run|skipped|error, ... }. */
export const loadState = () => (existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : {});
export const saveState = (s) => writeFileSync(STATE, JSON.stringify(s, null, 1));
export const ensureDirs = () => mkdirSync(SCREENS, { recursive: true });

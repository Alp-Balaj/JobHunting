// Shared loaders and the skill matcher. Everything else in this repo imports from here.
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as yaml from 'js-yaml';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const OUT_DIR = path.join(ROOT, 'out');

// ../.env (the repo root, gitignored): DESK_URL, DESK_PASSPHRASE, BRENNT_URL, BRENNT_PASSPHRASE.
// Real environment variables win; this only fills in what is unset.
(() => {
  const f = path.join(ROOT, '..', '.env');
  if (!existsSync(f)) return;
  for (const raw of readFileSync(f, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq < 1) continue;
    const k = line.slice(0, eq).trim(); let v = line.slice(eq + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (process.env[k] === undefined) process.env[k] = v;
  }
})();

export const STATES = ['have', 'learning', 'not-yet'];
export const CATEGORY_ORDER = ['languages', 'backend', 'frontend', 'data', 'cloud', 'devops', 'ai', 'testing', 'practices', 'tooling'];
export const CATEGORY_LABEL = {
  languages: 'Languages', backend: 'Backend', frontend: 'Frontend', data: 'Data', cloud: 'Cloud',
  devops: 'DevOps', ai: 'AI', testing: 'Testing', practices: 'Practices', tooling: 'Tooling',
};

export function loadYaml(file) {
  return yaml.load(readFileSync(file, 'utf8'));
}

export function loadPipeline() {
  return loadYaml(path.join(ROOT, 'pipeline.yml'));
}

export function loadProfile() {
  return loadYaml(path.join(ROOT, 'profile.yml'));
}

/** Load skills.yml and validate the parts the scripts rely on. Throws on a broken file. */
export function loadSkills() {
  const doc = loadYaml(path.join(ROOT, 'skills.yml'));
  const skills = doc?.skills;
  if (!Array.isArray(skills) || skills.length === 0) throw new Error('skills.yml: `skills` must be a non-empty list');
  const seen = new Set();
  for (const s of skills) {
    if (!s.id || !/^[a-z0-9-]+$/.test(s.id)) throw new Error(`skills.yml: bad id ${JSON.stringify(s.id)}`);
    if (seen.has(s.id)) throw new Error(`skills.yml: duplicate id ${s.id}`);
    seen.add(s.id);
    if (!s.name) throw new Error(`skills.yml: ${s.id} has no name`);
    if (!STATES.includes(s.state)) throw new Error(`skills.yml: ${s.id} state must be one of ${STATES.join('|')}`);
    if (!CATEGORY_ORDER.includes(s.category)) throw new Error(`skills.yml: ${s.id} category ${s.category} unknown`);
    s.aliases ??= [];
    s.patterns ??= [];
    s.evidence ??= [];
  }
  return skills;
}

/** Absolute path of another repo, from pipeline.yml. */
export function repoPath(pipeline, key) {
  const rel = pipeline?.paths?.[key];
  if (!rel) throw new Error(`pipeline.yml: paths.${key} missing`);
  return path.resolve(ROOT, rel);
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * One RegExp per alias/pattern. Aliases are case-insensitive and bounded so
 * "go" never matches "Django" and "c#" is a whole token. Patterns are used
 * verbatim and case-sensitive, for words that need capitalisation to mean
 * anything (Go, Rust, Java, Node, REST).
 */
export function buildMatchers(skills) {
  return skills.map((s) => {
    const res = [];
    for (const a of s.aliases) {
      if (!a) continue;
      res.push(new RegExp(`(?<![\\w#+.])${escapeRe(a)}(?![\\w#+])`, 'i'));
    }
    for (const p of s.patterns) res.push(new RegExp(p));
    return { skill: s, res };
  });
}

/**
 * Which skills does this text mention? Returns a Map id -> { skill, terms }.
 * `terms` is the set of alias/pattern texts that hit, kept so the report can
 * show *why* a skill was detected.
 */
export function detectSkills(text, matchers) {
  const hits = new Map();
  if (!text) return hits;
  for (const { skill, res } of matchers) {
    for (const re of res) {
      const m = re.exec(text);
      if (m) {
        const cur = hits.get(skill.id) ?? { skill, terms: new Set() };
        cur.terms.add(m[0]);
        hits.set(skill.id, cur);
      }
    }
  }
  return hits;
}

/** Stable key for a posting URL. Shared with jobscan/fetch-jd.mjs: keep in sync. */
export function urlKey(url) {
  return createHash('sha1').update(String(url).trim()).digest('hex').slice(0, 16);
}

/** jobscan output: data/jobs.json plus any fetched descriptions in data/jd/. */
export function loadJobs(pipeline) {
  const dir = path.join(repoPath(pipeline, 'jobscan'), 'data');
  const file = path.join(dir, 'jobs.json');
  if (!existsSync(file)) throw new Error(`no scan output at ${file} — run \`node scan.mjs\` in jobscan first`);
  const scan = JSON.parse(readFileSync(file, 'utf8'));
  const jdDir = path.join(dir, 'jd');
  const jd = new Map();
  if (existsSync(jdDir)) {
    for (const f of readdirSync(jdDir)) {
      if (!f.endsWith('.json')) continue;
      try {
        const d = JSON.parse(readFileSync(path.join(jdDir, f), 'utf8'));
        if (d?.url) jd.set(urlKey(d.url), d);
      } catch { /* skip a broken file; fetch-jd will rewrite it */ }
    }
  }
  return { scan, jd };
}

/** Everything we have to read about one posting, as one string. */
export function postingText(job, jdDoc) {
  const parts = [job.title, job.company, job.location, job.description ?? ''];
  if (jdDoc?.text) parts.push(jdDoc.text);
  return parts.filter(Boolean).join('\n');
}

export const slugify = (s) => String(s).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'posting';

/**
 * One key per employer, however a board spells it: "Vexcash AG" and "vexcash" are the same company.
 * The name as a slug, without the legal form at its end. '' when there is no name to go by.
 */
const LEGAL_FORMS = new Set(['gmbh', 'ag', 'se', 'kg', 'ug', 'inc', 'ltd', 'llc', 'plc', 'corp', 'co', 'bv', 'sa', 'srl', 'ab']);
export function companyKey(name) {
  const parts = String(name ?? '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').split(/[^a-z0-9]+/).filter(Boolean);
  while (parts.length > 1 && LEGAL_FORMS.has(parts.at(-1))) parts.pop();
  return parts.join('-').slice(0, 48).replace(/-+$/, '');
}

/**
 * Whether a posting's place is in Kosovo: the country by name or code, or the capital however a board spells it.
 * A board that gives the town alone (Telegrafi Jobs) has the country added by its provider, so other towns need no list here.
 * A place given as one of two ("Kosovo or Albania", all Talenta knows about most of its rows) is not marked: it may be the other.
 */
export function inKosovo(location) {
  const place = String(location ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  if (/\bor\b/i.test(place)) return false;
  return /kosov|prishtin|pristina/i.test(place) || /(^|[^A-Za-z])XK([^A-Za-z]|$)/.test(place);
}

export const todayStr = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function hasEvidence(skill) {
  return Array.isArray(skill.evidence) && skill.evidence.some((e) => typeof e === 'string' && e.trim());
}

/** An evidence entry is an http(s) link or a .tex block path inside the cv repo (no "..", no absolute path). */
export function evidenceShape(e) {
  const s = String(e ?? '');
  if (s.length > 500 || /[\s\u0000-\u001f]/.test(s)) return false;
  if (/^https?:\/\/[^/]+/i.test(s)) { try { return /^https?:$/.test(new URL(s).protocol); } catch { return false; } }
  return /^[a-z0-9][a-z0-9_./-]*\.tex$/i.test(s) && !s.split('/').includes('..');
}

/** LaTeX-escape plain text for the CV. Names that are already escaped in skills.yml (C\#) pass through. */
export function tex(s) {
  return String(s).replace(/(?<!\\)([&%$#_{}~^])/g, '\\$1');
}

// ── The Skills section ──────────────────────────────────────────────────────
/** Category → row on the CV. Data folds into Backend and Testing into Practices: on a one-page CV those splits bought nothing. */
export const CV_ROW_OF = { data: 'backend', testing: 'practices' };
export const CV_ROW_ORDER = CATEGORY_ORDER.filter((c) => !CV_ROW_OF[c]);

/** Most skills one row prints. A row is read at a glance; past this it wraps onto a second line and stops being one. */
export const CV_ROW_MAX = 9;

/**
 * The `cv` field of a skill decides whether an evidenced `have` skill gets a place in a Skills row:
 *   (absent)    every CV
 *   cv: wanted  only an application whose posting names it; bullets carry it everywhere else
 *   cv: false   never a row; bullets carry it
 */
export const inSharedRow = (s) => s.cv !== false && s.cv !== 'wanted';
export const inRowWhenWanted = (s) => s.cv === 'wanted';

/**
 * \skillrow lines for the skills given (the caller has already applied the rule: have + evidence,
 * plus, for an application, everything the posting names). Inside a row the skills the posting
 * asks for come first, so the first words of every row are the ones the reader is scanning for.
 * Rows with a committed skill carry a comment naming it. Spoken languages are in the header.
 * `labels` (id → text) prints a skill in the posting's own words (lib/tailoring.mjs postingLabel);
 * the row's comment says which name it stands for.
 *
 * A row holds at most CV_ROW_MAX skills. What the posting asks for always prints, however many
 * that is; the rest fill the row in skills.yml order, so that order is the priority. Anything
 * left out is named in the row's comment: nothing drops off a CV without a trace in its source.
 */
export function skillRows(skills, { wantedIds = new Set(), committedIds = new Set(), labels = new Map(), weights = null } = {}) {
  const rows = [];
  // With `weights` (an application) the rows that hold what the posting weighs most come first, and inside
  // a row the heavier skill leads; ties keep CV_ROW_ORDER / skills.yml order. Without it (the shared block) nothing moves.
  const w = (s) => weights?.get(s.id) ?? 0;
  const rowWeight = (row) => skills.filter((s) => (CV_ROW_OF[s.category] ?? s.category) === row && wantedIds.has(s.id)).reduce((t, s) => t + w(s), 0);
  const order = weights ? [...CV_ROW_ORDER].map((r, i) => [r, i]).sort((a, b) => rowWeight(b[0]) - rowWeight(a[0]) || a[1] - b[1]).map(([r]) => r) : CV_ROW_ORDER;
  for (const row of order) {
    const inRow = skills.filter((s) => (CV_ROW_OF[s.category] ?? s.category) === row);
    if (!inRow.length) continue;
    const wanted = inRow.filter((s) => wantedIds.has(s.id)).map((s, i) => [s, i]).sort((x, y) => w(y[0]) - w(x[0]) || x[1] - y[1]).map(([s]) => s);
    const rest = inRow.filter((s) => !wantedIds.has(s.id));
    const room = Math.max(0, CV_ROW_MAX - wanted.length);
    const ordered = [...wanted, ...rest.slice(0, room)];
    const names = ordered.map((s) => tex(labels.get(s.id) ?? s.label ?? s.name)).join(', ');
    const learn = ordered.filter((s) => committedIds.has(s.id)).map((s) => s.name);
    const cut = rest.slice(room).map((s) => s.name);
    const worded = ordered.filter((s) => labels.has(s.id) && labels.get(s.id) !== (s.label ?? s.name)).map((s) => `${labels.get(s.id)} for ${s.name}`);
    const notes = [
      learn.length ? `committed, learn before the interview: ${learn.join(', ')}` : '',
      worded.length ? `the posting's words: ${worded.join(', ')}` : '',
      cut.length ? `left out, row holds ${CV_ROW_MAX}: ${cut.join(', ')}` : '',
    ].filter(Boolean);
    rows.push(`\\skillrow{${CATEGORY_LABEL[row]}}{${names}}${notes.length ? `   % ${notes.join(' · ')}` : ''}`);
  }
  return rows;
}

/** The skill-id tags on each \tb bullet of a cv content block, in order. [] when the file has none. */
export function bulletTags(file) {
  if (!existsSync(file)) return [];
  return [...readFileSync(file, 'utf8').matchAll(/\\tb\{([^}]*)\}/g)]
    .map((m) => m[1].split(',').map((x) => x.trim()).filter(Boolean));
}

/** The text of each \tb bullet of a cv content block, in the same order as bulletTags. Braces inside a bullet are balanced. */
export function bulletTexts(file) {
  if (!existsSync(file)) return [];
  const src = readFileSync(file, 'utf8');
  const out = [];
  for (const m of src.matchAll(/\\tb\{[^}]*\}\{/g)) {
    const start = m.index + m[0].length;
    let i = start;
    for (let depth = 1; i < src.length && depth; i++) {
      if (src[i] === '\\') i++;            // an escaped brace (\{, \}) is text
      else if (src[i] === '{') depth++;
      else if (src[i] === '}') depth--;
    }
    out.push(src.slice(start, i - 1));
  }
  return out;
}

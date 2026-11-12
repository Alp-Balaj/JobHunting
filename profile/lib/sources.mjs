// The scan's sources: jobscan/config/portals.yml, read and edited for the desk's Sources tab.
//
// portals.yml is mostly comments: why a board is there, what was verified and when. A form edit must not
// lose them, so an entry is changed in the text, stanza by stanza: the lines of that one entry are
// replaced, everything around it stays byte for byte. The result is parsed again and must equal the
// intended list, or nothing is written. The whole file is also editable as text (lib/desk-files.mjs, kind
// 'portals'), checked with checkPortals() below.
import { readFileSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';
import path from 'node:path';
import * as yaml from 'js-yaml';
import { loadPipeline, repoPath } from './common.mjs';

export const SECTIONS = ['job_boards', 'tracked_companies'];
// Keys the form edits; anything else an entry carries (offices, api, slug, …) is kept and shown as YAML.
export const FORM_KEYS = ['name', 'careers_url', 'provider', 'enabled', 'remote_board', 'remote_scope', 'max_pages', 'fetchDetails'];
const KEY_ORDER = ['name', 'careers_url', 'provider', 'remote_board', 'remote_scope', 'max_pages', 'fetchDetails'];

const fail = (code, msg) => Object.assign(new Error(msg), { code });
const jobscan = () => repoPath(loadPipeline(), 'jobscan');
export const portalsPath = () => path.join(jobscan(), 'config', 'portals.yml');

export function readPortals() {
  const f = portalsPath();
  const text = existsSync(f) ? readFileSync(f, 'utf8') : '';
  let doc = {}; let error = null;
  try { doc = yaml.load(text) ?? {}; } catch (e) { error = e.message.split('\n')[0]; }
  return { text, doc, error };
}

/** Every entry, both sections, in file order: { section, index, entry }. */
export function listEntries(doc) {
  return SECTIONS.flatMap((section) => (Array.isArray(doc?.[section]) ? doc[section] : []).map((entry, index) => ({ section, index, entry })));
}

/** Problems with one entry, as sentences. `others` are the names already taken. */
export function checkEntry(e, section, { others = [], providers = null } = {}) {
  const errs = [];
  if (!e || typeof e !== 'object' || Array.isArray(e)) return ['an entry must be a mapping'];
  const name = typeof e.name === 'string' ? e.name.trim() : '';
  if (!name) errs.push('every entry needs a name');
  else if (name.length > 80) errs.push(`the name "${name.slice(0, 30)}…" is longer than 80 characters`);
  else if (others.includes(name)) errs.push(`two entries are named "${name}"; the scan reports and probes by name, so each needs its own`);
  const who = name ? `"${name}"` : 'an entry';
  if (e.careers_url !== undefined && !(typeof e.careers_url === 'string' && /^https?:\/\/\S+$/i.test(e.careers_url) && URL.canParse(e.careers_url))) errs.push(`${who}: careers_url must be an http(s) link`);
  if (e.provider !== undefined) {
    if (typeof e.provider !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(e.provider)) errs.push(`${who}: provider must be a provider id such as greenhouse`);
    else if (providers && !providers.includes(e.provider)) errs.push(`${who}: there is no provider "${e.provider}" in jobscan/providers`);
  }
  if (section === 'job_boards' && !e.provider) errs.push(`${who}: a job board names its provider`);
  if (section === 'tracked_companies' && !e.provider && !e.careers_url) errs.push(`${who}: give a careers_url, or name the provider`);
  for (const k of ['enabled', 'remote_board', 'fetchDetails']) if (e[k] !== undefined && typeof e[k] !== 'boolean') errs.push(`${who}: ${k} is true or false`);
  if (e.remote_scope !== undefined && (typeof e.remote_scope !== 'string' || !e.remote_scope.trim())) errs.push(`${who}: remote_scope is a place, such as Germany`);
  if (e.max_pages !== undefined && !(Number.isInteger(e.max_pages) && e.max_pages >= 1 && e.max_pages <= 100)) errs.push(`${who}: max_pages is a whole number from 1 to 100`);
  if (e.offices !== undefined && !(e.offices && typeof e.offices === 'object' && !Array.isArray(e.offices) && Object.values(e.offices).every((v) => Array.isArray(v) && v.every((t) => typeof t === 'string')))) errs.push(`${who}: offices maps a place to a list of words, e.g. "Prishtina, Kosovo": [prishtin, kosov]`);
  return errs;
}

/** The whole document, for a text edit of portals.yml: { errors, warnings }. */
export function checkPortals(text, { providers = null } = {}) {
  const errors = []; const warnings = [];
  let doc; try { doc = yaml.load(text); } catch (e) { return { errors: [`portals.yml is not valid YAML: ${e.message.split('\n')[0]}`], warnings }; }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return { errors: ['portals.yml must be a mapping with job_boards and tracked_companies'], warnings };
  for (const s of SECTIONS) if (doc[s] != null && !Array.isArray(doc[s])) errors.push(`${s} must be a list`);
  if (errors.length) return { errors, warnings };
  const names = [];
  for (const { section, entry } of listEntries(doc)) { errors.push(...checkEntry(entry, section, { others: names, providers })); names.push(String(entry?.name ?? '').trim()); }
  if (!listEntries(doc).some(({ entry }) => entry?.enabled !== false)) warnings.push('no entry is enabled: a scan would find nothing');
  if (doc.retain_days !== undefined && !(Number.isInteger(doc.retain_days) && doc.retain_days >= 0)) errors.push('retain_days is a whole number of days, 0 or more');
  return { errors, warnings };
}

// ───────────────────────────── text surgery ─────────────────────────────
const TOP = /^[A-Za-z_][\w-]*\s*:/;
const ITEM = /^(\s*)-(\s|$)/;

/**
 * Where each entry of `section` sits in the text: { start, end, indent, head, empty } with line numbers
 * (end exclusive). An item ends before the comments and blank lines that lead into the next one, which
 * belong to that one. null when the section is not laid out as a plain block list the form can edit.
 */
function locate(lines, section, count) {
  const head = lines.findIndex((l) => new RegExp(`^${section}\\s*:`).test(l));
  if (head < 0) return count ? null : { head: -1, items: [], end: lines.length, indent: '  ' };
  const rest = lines[head].replace(/^[^:]+:/, '').replace(/\s+#.*$/, '').trim();
  if (rest && rest !== '[]') return null;                       // flow style or an inline value
  if (rest === '[]' && count) return null;
  let end = lines.length;
  for (let i = head + 1; i < lines.length; i++) if (TOP.test(lines[i])) { end = i; break; }
  const starts = []; let indent = null;
  for (let i = head + 1; i < end; i++) {
    const m = ITEM.exec(lines[i]); if (!m) continue;
    if (indent === null) indent = m[1];
    if (m[1] === indent) starts.push(i);
  }
  if (starts.length !== count) return null;
  const items = starts.map((s, n) => {
    let e = n + 1 < starts.length ? starts[n + 1] : end;
    while (e > s + 1 && /^\s*(#.*)?$/.test(lines[e - 1])) e--;
    return { start: s, end: e };
  });
  // The last item's trailing comments and blanks: new entries go after the item, before those.
  return { head, items, end, indent: indent ?? '  ', empty: rest === '[]' };
}

/** A scalar the way portals.yml writes it: links and anything YAML could misread in double quotes. */
function scalar(v) {
  if (typeof v !== 'string') return String(v);
  const plain = /^[A-Za-z0-9][\w .()&+/,-]*$/.test(v) && !/^(true|false|yes|no|on|off|null|~|[-+]?[\d.]+(e[-+]?\d+)?)$/i.test(v) && !/:\s|\s#|,\s*$/.test(v) && !/^https?:/i.test(v);
  return plain ? v : JSON.stringify(v);
}
const isScalar = (v) => v === undefined || v === null || ['string', 'number', 'boolean'].includes(typeof v);

/** One entry as YAML lines at `indent`, keys in a readable order, enabled last. */
function stanza(entry, indent) {
  const ordered = {};
  for (const k of KEY_ORDER) if (entry[k] !== undefined) ordered[k] = entry[k];
  for (const k of Object.keys(entry)) if (!(k in ordered) && k !== 'enabled') ordered[k] = entry[k];
  if (entry.enabled !== undefined) ordered.enabled = entry.enabled;
  const out = [];
  for (const [k, v] of Object.entries(ordered)) {
    if (isScalar(v)) out.push(`${k}: ${scalar(v)}`);
    // A mapping of lists (offices) keeps its lists on one line, as the file writes them.
    else out.push(...yaml.dump({ [k]: v }, { lineWidth: -1, noRefs: true, flowLevel: 2, quotingType: '"' }).replace(/\n$/, '').split('\n'));
  }
  return out.map((l, i) => `${indent}${i ? '  ' : '- '}${l}`);
}

/**
 * Change entry `it` in place, one line per changed key, so a toggle is a one-line diff and the lines
 * nobody touched keep their quoting and comments. false when a changed key is not a one-line scalar
 * on both sides: the caller rewrites the stanza instead.
 */
function patchItem(lines, it, indent, before, after) {
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((k) => !isDeepStrictEqual(before[k], after[k]));
  if (!keys.length) return true;
  if (!keys.every((k) => isScalar(before[k]) && isScalar(after[k]))) return false;
  const esc = (k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const lineOf = (k) => {
    const re = new RegExp(`^(${indent}(?:- |  ))${esc(k)}(\\s*:\\s*)(.*?)(\\s+#.*)?$`);
    for (let i = it.start; i < it.end; i++) { const m = re.exec(lines[i]); if (m) return { i, m }; }
    return null;
  };
  const plan = [];
  for (const k of keys) {
    const at = lineOf(k);
    if (before[k] !== undefined && !at) return false;
    if (at && after[k] === undefined && at.m[1].endsWith('- ')) return false;        // the key on the "- " line cannot just go
    if (at && at.i + 1 < it.end && lines[at.i + 1].startsWith(`${indent}    `)) return false;   // a block value under it
    plan.push({ k, at });
  }
  const inserts = [];
  for (const { k, at } of plan) {
    if (after[k] === undefined) lines[at.i] = null;
    else if (at) lines[at.i] = `${at.m[1]}${k}${at.m[2]}${scalar(after[k])}${at.m[4] ?? ''}`;
    else inserts.push(`${indent}  ${k}: ${scalar(after[k])}`);
  }
  if (inserts.length) {
    // New keys go before `enabled:`, which the file keeps last, or at the end of the stanza.
    const en = lineOf('enabled'); const at = en && lines[en.i] !== null && !en.m[1].endsWith('- ') ? en.i : it.end;
    lines.splice(at, 0, ...inserts);
  }
  for (let i = lines.length - 1; i >= 0; i--) if (lines[i] === null) lines.splice(i, 1);
  return true;
}

/**
 * The text with one change made: { op: 'put', section, index?, entry } replaces entry `index` (or appends
 * when index is undefined), { op: 'delete', section, index } removes it, { op: 'move', section, index, to }
 * moves it to the other section. Throws 422 when the result does not parse back to the intended document.
 */
export function editPortals(text, change) {
  const doc = yaml.load(text) ?? {};
  const want = structuredClone(doc);
  const { op, section, index } = change;
  if (!SECTIONS.includes(section)) throw fail(400, 'section is job_boards or tracked_companies');
  const list = Array.isArray(doc[section]) ? doc[section] : [];
  if (index !== undefined && !(Number.isInteger(index) && index >= 0 && index < list.length)) throw fail(404, `no entry ${index} in ${section}`);
  let lines = text.split('\n');
  const where = (s) => { const loc = locate(lines, s, Array.isArray(doc[s]) ? doc[s].length : 0); if (!loc) throw fail(409, `${s} in portals.yml is not a plain list the form can edit; change it in the YAML editor`); return loc; };

  const append = (s, entry) => {
    const loc = where(s);
    if (loc.head < 0) {                                       // no such section yet
      while (lines.length && lines[lines.length - 1] === '') lines.pop();
      lines.push('', `${s}:`, ...stanza(entry, '  '), '');
    } else {
      if (loc.empty) lines[loc.head] = `${s}:`;
      const at = loc.items.length ? loc.items[loc.items.length - 1].end : loc.head + 1;
      lines.splice(at, 0, ...(loc.items.length ? [''] : []), ...stanza(entry, loc.indent));
    }
    (want[s] ??= []).push(entry);
  };
  const remove = (s, i) => {
    const loc = where(s); const it = loc.items[i];
    // Its blank separator goes with it, so two entries do not end up two blank lines apart.
    let { start, end } = it; if (lines[end] === '' && end < lines.length) end++;
    lines.splice(start, end - start);
    want[s].splice(i, 1);
  };

  if (op === 'put') {
    const entry = change.entry;
    if (index === undefined) append(section, entry);
    else {
      const loc = where(section); const it = loc.items[index];
      if (!patchItem(lines, it, loc.indent, list[index] ?? {}, entry)) lines.splice(it.start, it.end - it.start, ...stanza(entry, loc.indent));
      want[section][index] = entry;
    }
  } else if (op === 'delete') {
    if (index === undefined) throw fail(400, 'which entry?');
    remove(section, index);
  } else if (op === 'move') {
    if (index === undefined) throw fail(400, 'which entry?');
    const to = SECTIONS.find((s) => s !== section);
    const entry = list[index];
    remove(section, index);
    // `remove` changed the text; the target section is located again on the new lines.
    const reparsed = yaml.load(lines.join('\n')) ?? {}; doc[section] = reparsed[section]; doc[to] = reparsed[to];
    append(to, entry);
  } else throw fail(400, `unknown change ${op}`);

  const out = lines.join('\n');
  let got; try { got = yaml.load(out) ?? {}; } catch (e) { throw fail(422, `the edit would break portals.yml (${e.message.split('\n')[0]}); nothing was written`); }
  for (const s of SECTIONS) { if (Array.isArray(want[s]) && !want[s].length && got[s] == null) got[s] = []; }
  if (!isDeepStrictEqual(JSON.parse(JSON.stringify(got)), JSON.parse(JSON.stringify(want)))) throw fail(422, 'the edit did not come out as intended (an unusual layout in portals.yml); nothing was written. Use the YAML editor.');
  return out;
}

// ───────────────────────────── routing ─────────────────────────────
// route.mjs runs in a child: loading the providers patches dns.lookup process-wide. Cached until
// portals.yml or the providers folder changes.
let routeCache = { key: null, value: null };
export function routes() {
  const js = jobscan(); const f = portalsPath(); const dir = path.join(js, 'providers');
  const key = `${existsSync(f) ? statSync(f).mtimeMs : 0}:${statSync(dir).mtimeMs}`;
  if (routeCache.key === key) return routeCache.value;
  let value;
  try { value = JSON.parse(execFileSync(process.execPath, ['route.mjs'], { cwd: js, encoding: 'utf8', timeout: 20e3, stdio: ['ignore', 'pipe', 'pipe'] })); }
  catch (e) { value = { providers: [], routes: {}, error: String(e.stderr || e.message).trim().split('\n').pop() }; }
  routeCache = { key, value };
  return value;
}
/** The provider a not-yet-saved entry would go to, without network. */
export function routeOne(entry) {
  try {
    const out = JSON.parse(execFileSync(process.execPath, ['route.mjs', '--stdin'], { cwd: jobscan(), input: JSON.stringify([entry]), encoding: 'utf8', timeout: 20e3, stdio: ['pipe', 'pipe', 'pipe'] }));
    return out.routes[entry.name] ?? { error: 'no provider claims it' };
  } catch (e) { return { error: String(e.stderr || e.message).trim().split('\n').pop() }; }
}

/** The last probe of each entry (jobscan/probe.mjs), by name. */
export function probes() {
  try { return JSON.parse(readFileSync(path.join(jobscan(), 'data', 'probe.json'), 'utf8')); } catch { return {}; }
}

export function writePortals(text) { writeFileSync(portalsPath(), text); }

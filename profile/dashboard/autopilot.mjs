// dashboard/autopilot.mjs — the desk's window on autopilot/ (the unattended applier).
//
// Reads autopilot's own files (config.yml, answers.yml, log.jsonl, state.json, screens/, STOP): the files are the truth, not this
// process's memory, so a desk restart loses only the child it spawned. The one thing the desk starts is `node autopilot/run.mjs`
// (or `--once`), never with a dry-run override: config.yml's `dry_run` stays the single switch, and this module is the only
// writer of it, behind the typed phrase below. The MCP gets `summary()` only (read-only).
//
// Everything that comes from postings and forms (company, title, reasons, field labels, URLs) is untrusted text: it is cut to a
// length here and links are only ever http(s); the page renders it with textContent/escaping.
import { readFileSync, writeFileSync, existsSync, readdirSync, lstatSync, mkdirSync, realpathSync, renameSync, unlinkSync, openSync, readSync, closeSync, fstatSync } from 'node:fs';
import { spawn, execFile } from 'node:child_process';
import path from 'node:path';
import * as yaml from 'js-yaml';

export const LIVE_PHRASE = 'SUBMIT FOR REAL';
const DECISIONS = ['submitted', 'dry-run', 'needs-you', 'unconfirmed', 'skipped', 'gone', 'error'];
const PROBLEMS = ['fatal', 'cycle-abort', 'scan-error', 'fetch-error', 'record-error'];
const SHOT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,150}\.(png|jpg)$/;
const SHOT_TYPE = { '.png': 'image/png', '.jpg': 'image/jpeg' };
// config.yml values the desk may change, with their bounds. dry_run is not one of them (its own op).
const CONFIG_RULES = {
  threshold: { min: 0, max: 1, int: false, label: 'threshold (0 to 1)' },
  max_per_day: { min: 1, max: 50, int: true, label: 'max_per_day (1 to 50)' },
  max_per_company: { min: 1, max: 10, int: true, label: 'max_per_company (1 to 10)' },
  interval_minutes: { min: 5, max: 1440, int: true, label: 'interval_minutes (5 to 1440)' },
};
const ANSWERS_MAX = 20000;   // bytes
const LOG_TAIL = 4 * 1024 * 1024;
const OUT_LINES = 300;
const err = (code, message) => Object.assign(new Error(message), { code });
const cut = (v, n = 300) => String(v ?? '').slice(0, n);
const httpUrl = (u) => { const s = String(u ?? '').trim().slice(0, 2000); return /^https?:\/\/[^\s]+$/i.test(s) ? s : null; };
const shotName = (v) => { const b = path.basename(String(v ?? '').replace(/\\/g, '/')); return SHOT.test(b) ? b : null; };
const localDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
// config.yml and answers.yml may be symlinks onto the volume: write the real file, never replace the link.
const atomic = (file, text) => { try { file = realpathSync(file); } catch { /* new file */ } const tmp = `${file}.tmp-${process.pid}`; writeFileSync(tmp, text); renameSync(tmp, file); };

export function createAutopilot({ repo, json, readBody }) {
  const DIR = process.env.AUTOPILOT_DIR ? path.resolve(process.env.AUTOPILOT_DIR) : path.join(repo, 'autopilot');
  const F = { run: path.join(DIR, 'run.mjs'), config: path.join(DIR, 'config.yml'), answers: path.join(DIR, 'answers.yml'), log: path.join(DIR, 'log.jsonl'), state: path.join(DIR, 'state.json'), stop: process.env.DESK_MODE === 'cloud' && process.env.DATA_DIR ? path.join(path.resolve(process.env.DATA_DIR), 'autopilot', 'STOP') : path.join(DIR, 'STOP'),   // same rule as autopilot/lib/common.mjs; a real file, never a link
     screens: path.join(DIR, 'screens') };
  let child = null;   // { proc, mode, startedAt, out: [], partial, exit: null }
  let lastExit = null;

  // ───────────── files ─────────────
  function cfg() {
    let c = {}; try { c = yaml.load(readFileSync(F.config, 'utf8')) ?? {}; } catch { /* missing or unreadable: defaults */ }
    if (typeof c !== 'object' || Array.isArray(c)) c = {};
    const num = (k, d) => (Number.isFinite(Number(c[k])) ? Number(c[k]) : d);
    return { dry_run: c.dry_run !== false, threshold: num('threshold', 0.75), max_per_day: num('max_per_day', 10), max_per_company: num('max_per_company', 1), interval_minutes: num('interval_minutes', 60), scan: c.scan !== false, headless: c.headless !== false };
  }
  let logCache = { sig: '', rows: [] };
  function readLog() {
    if (!existsSync(F.log)) return [];
    const fd = openSync(F.log, 'r');
    try {
      const st = fstatSync(fd); const sig = `${st.size}:${st.mtimeMs}`; if (sig === logCache.sig) return logCache.rows;
      const start = Math.max(0, st.size - LOG_TAIL); const buf = Buffer.alloc(st.size - start); readSync(fd, buf, 0, buf.length, start);
      let lines = buf.toString('utf8').split('\n'); if (start > 0) lines = lines.slice(1);   // the first line of a tail is cut
      const rows = []; for (const l of lines) { if (!l) continue; try { const e = JSON.parse(l); if (e && typeof e === 'object') rows.push(e); } catch { /* torn line */ } }
      logCache = { sig, rows }; return rows;
    } finally { closeSync(fd); }
  }
  const readState = () => { try { const s = JSON.parse(readFileSync(F.state, 'utf8')); return s && typeof s === 'object' ? s : {}; } catch { return {}; } };

  const shape = (e) => ({
    ts: cut(e.ts, 40), event: e.event, key: cut(e.key, 80), company: cut(e.company, 120), title: cut(e.title, 200), url: httpUrl(e.url), score: Number.isFinite(Number(e.score)) ? Number(e.score) : null,
    ats: cut(e.ats, 40) || null, reason: cut(e.reason ?? e.error, 400) || null, missing: Array.isArray(e.missing) ? e.missing.slice(0, 20).map((m) => cut(typeof m === 'string' ? m : (m?.label ?? JSON.stringify(m)), 160)) : [],
    screenshot: shotName(e.screenshot),
  });

  // ───────────── read API ─────────────
  function status() {
    const c = cfg(); const rows = readLog(); const today = localDay();
    const decisions = rows.filter((e) => DECISIONS.includes(e.event));
    const todays = decisions.filter((e) => e.ts && localDay(new Date(e.ts)) === today);
    const n = (name, list) => list.filter((e) => e.event === name).length;
    const counted = (c.dry_run ? ['submitted', 'unconfirmed', 'dry-run'] : ['submitted', 'unconfirmed']);   // what run.mjs counts against max_per_day
    const used = todays.filter((e) => counted.includes(e.event)).length;
    const lastCycle = [...rows].reverse().find((e) => e.event === 'cycle') ?? null;
    const lastProblem = [...rows].reverse().find((e) => PROBLEMS.includes(e.event)) ?? null;
    const stopFile = existsSync(F.stop);
    const alive = !!child && child.exit === null;
    return {
      available: existsSync(F.run),
      state: stopFile ? 'stopped' : alive ? 'running' : 'idle',
      stopFile,
      process: { alive, mode: alive ? child.mode : null, pid: alive ? child.proc.pid : null, startedAt: alive ? child.startedAt : null, stopping: alive && !!child.stopping, last: lastExit },
      config: c, dryRun: c.dry_run, live: !c.dry_run, livePhrase: LIVE_PHRASE, rules: CONFIG_RULES,
      caps: { perDay: { used, max: c.max_per_day, counts: counted }, perCompany: c.max_per_company },
      today: Object.fromEntries(DECISIONS.map((d) => [d, n(d, todays)])),
      allTime: Object.fromEntries(DECISIONS.map((d) => [d, n(d, decisions)])),
      lastCycle: lastCycle ? { ts: cut(lastCycle.ts, 40), dry_run: lastCycle.dry_run !== false, eligible: lastCycle.eligible ?? null, result: Object.fromEntries(Object.entries(lastCycle).filter(([k, v]) => DECISIONS.includes(k) && Number.isFinite(v))) } : null,
      lastProblem: lastProblem && (!lastCycle || lastProblem.ts > lastCycle.ts) ? { ts: cut(lastProblem.ts, 40), event: lastProblem.event, text: cut(lastProblem.reason ?? lastProblem.error, 300) } : null,
      lastEvent: rows.length ? { ts: cut(rows.at(-1).ts, 40), event: cut(rows.at(-1).event, 40) } : null,
      needsYou: needsYou().length,
      screens: screens().length,
    };
  }
  function decisions({ status: st, limit = 25, offset = 0 } = {}) {
    if (st && !DECISIONS.includes(st)) throw err(400, `status must be one of ${DECISIONS.join(', ')}`);
    limit = Math.min(100, Math.max(1, Number(limit) || 25)); offset = Math.max(0, Number(offset) || 0);
    const all = readLog().filter((e) => (st ? e.event === st : DECISIONS.includes(e.event))).reverse();
    return { total: all.length, offset, limit, items: all.slice(offset, offset + limit).map(shape) };
  }
  function needsYou() {
    const state = readState(); const seen = new Set(); const out = [];
    for (const e of [...readLog()].reverse()) {   // newest first: a job's latest decision is the one that counts
      if (!DECISIONS.includes(e.event) || !e.key || seen.has(e.key)) continue; seen.add(e.key);
      if (e.event !== 'needs-you') continue;
      if (state[e.key] && state[e.key].status !== 'needs-you') continue;   // answered or applied since
      out.push(shape(e));
    }
    return out;
  }
  function screens() {
    if (!existsSync(F.screens)) return [];
    const byShot = new Map(); for (const e of readLog()) { const b = shotName(e.screenshot); if (b && DECISIONS.includes(e.event)) byShot.set(b, e); }
    return readdirSync(F.screens).filter((f) => SHOT.test(f)).map((name) => {
      let st; try { st = lstatSync(path.join(F.screens, name)); } catch { return null; }
      if (!st.isFile()) return null;
      const e = byShot.get(name);
      return { name, at: st.mtime.toISOString(), size: st.size, event: e?.event ?? null, company: cut(e?.company, 120) || null, title: cut(e?.title, 200) || null, url: httpUrl(e?.url), reason: cut(e?.reason, 300) || null, mtime: st.mtimeMs };
    }).filter(Boolean).sort((a, b) => b.mtime - a.mtime).slice(0, 60).map(({ mtime, ...s }) => s);
  }
  function screenFile(name) {
    if (typeof name !== 'string' || path.basename(name) !== name || !SHOT.test(name)) throw err(400, 'bad screenshot name');
    const f = path.join(F.screens, name);
    if (path.dirname(f) !== F.screens) throw err(400, 'bad screenshot name');
    let st; try { st = lstatSync(f); } catch { throw err(404, 'no such screenshot'); }
    if (!st.isFile()) throw err(404, 'no such screenshot');
    return { file: f, type: SHOT_TYPE[path.extname(name)] };
  }
  const answersText = () => (existsSync(F.answers) ? readFileSync(F.answers, 'utf8') : '');
  const output = (from = 0) => (child || lastExit ? { alive: !!child && child.exit === null, mode: child?.mode ?? null, lines: (child?.out ?? []).slice(Math.max(0, from - (child?.dropped ?? 0))), next: (child?.dropped ?? 0) + (child?.out.length ?? 0) } : { alive: false, mode: null, lines: [], next: 0 });

  // ───────────── process ─────────────
  function killTree(proc) {
    if (!proc || proc.exitCode !== null) return;
    if (process.platform === 'win32') execFile('taskkill', ['/pid', String(proc.pid), '/T', '/F'], () => {});   // the browser it launched goes too
    else proc.kill('SIGTERM');
  }
  process.on('exit', () => { if (child && child.exit === null) { try { child.proc.kill(); } catch { /* gone */ } } });   // the desk goes, the child goes
  function spawnRun(mode) {
    if (!existsSync(F.run)) throw err(404, 'autopilot is not installed on this desk');
    if (child && child.exit === null) throw err(409, `autopilot is already running (${child.mode})`);
    const env = { ...process.env, FORCE_COLOR: '0' }; for (const k of ['PASSPHRASE', 'MCP_TOKEN', 'ICS_TOKEN']) delete env[k];   // it needs none of the desk's secrets
    const args = [F.run, ...(mode === 'once' ? ['--once'] : [])];   // never a dry-run override: config.yml decides
    const proc = spawn(process.execPath, args, { cwd: repo, shell: false, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const me = { proc, mode, startedAt: new Date().toISOString(), out: [], dropped: 0, partial: '', exit: null, stopping: false };
    const push = (line) => { me.out.push(cut(line, 500)); if (me.out.length > OUT_LINES) { me.out.shift(); me.dropped++; } };
    const feed = (d) => { const parts = (me.partial + String(d)).split(/\r?\n/); me.partial = parts.pop().slice(0, 2000); parts.forEach(push); };
    push(`$ node autopilot/run.mjs${mode === 'once' ? ' --once' : ''}`);
    proc.stdout.on('data', feed); proc.stderr.on('data', feed);
    proc.on('error', (e) => { push(`error: ${e.message}`); if (me.exit === null) { me.exit = { code: null, signal: null, at: new Date().toISOString() }; lastExit = { mode, ...me.exit }; } });
    proc.on('close', (code, signal) => { if (me.partial) push(me.partial); if (me.exit === null) { me.exit = { code, signal, at: new Date().toISOString() }; lastExit = { mode, ...me.exit }; } });
    child = me; return me;
  }

  // ───────────── controls ─────────────
  function start() {
    if (child && child.exit === null) throw err(409, `autopilot is already running (${child.mode})`);
    try { unlinkSync(F.stop); } catch { /* none */ }   // the human clicking Start lifts the kill switch on purpose
    spawnRun('loop'); return status();
  }
  function once() {
    if (existsSync(F.stop)) throw err(409, 'autopilot is stopped (STOP file). Press Start to lift it; one cycle will not run past it.');
    spawnRun('once'); return status();
  }
  function stop() {
    mkdirSync(path.dirname(F.stop), { recursive: true }); writeFileSync(F.stop, `stopped from the desk at ${new Date().toISOString()}\n`);
    const me = child;
    if (me && me.exit === null) {
      me.stopping = true;
      // STOP is checked before every job and right before the submit click: give it a moment to stop at a clean step, then end it.
      setTimeout(() => { if (me.exit === null) killTree(me.proc); }, 8000).unref();
    }
    return status();
  }
  // Rewrites only the value of one top-level `key:` line, keeping the comment after it; appends the line when the key is not there.
  function setLine(text, key, value) {
    const re = new RegExp(`^(${key}:[ \\t]*)([^\\s#]*)`, 'm');
    return re.test(text) ? text.replace(re, (_, k) => `${k}${value}`) : `${text}${text && !text.endsWith('\n') ? '\n' : ''}${key}: ${value}\n`;
  }
  function writeConfig(changes) {
    const before = existsSync(F.config) ? readFileSync(F.config, 'utf8') : '';
    let text = before; for (const [k, v] of Object.entries(changes)) text = setLine(text, k, v);
    let back; try { back = yaml.load(text) ?? {}; } catch (e) { throw err(500, `config.yml would not parse after the change: ${e.message}`); }
    for (const [k, v] of Object.entries(changes)) if (back[k] !== v) throw err(500, `could not set ${k} safely in config.yml; edit the file by hand`);
    atomic(F.config, text);
  }
  function setDryRun(body) {
    if (typeof body.dry_run !== 'boolean') throw err(400, 'dry_run must be true or false');
    const was = cfg().dry_run;
    if (body.dry_run === false) {
      // Going LIVE: the exact phrase, typed by a human into the modal, travels in the request. No default, no other path.
      if (body.confirm !== LIVE_PHRASE) throw err(403, `going live needs the confirmation phrase "${LIVE_PHRASE}"`);
      if (child && child.exit === null) throw err(409, 'stop autopilot first: a running process keeps the settings it started with');
      writeConfig({ dry_run: false }); return { ...status(), changed: was };
    }
    writeConfig({ dry_run: true });
    // run.mjs reads config.yml once at start, so a loop that began live would stay live: end it, the human starts it again.
    let killed = false; if (!was && child && child.exit === null) { child.stopping = true; killTree(child.proc); killed = true; }
    return { ...status(), changed: was, killed };
  }
  function setConfig(values) {
    if (!values || typeof values !== 'object' || Array.isArray(values)) throw err(400, 'values must be an object');
    const changes = {};
    for (const [k, v] of Object.entries(values)) {
      const r = CONFIG_RULES[k]; if (!r) throw err(400, `${k} cannot be changed here`);
      const x = typeof v === 'number' ? v : (typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN);
      if (!Number.isFinite(x) || x < r.min || x > r.max || (r.int && !Number.isInteger(x))) throw err(400, `${r.label}${r.int ? ', a whole number' : ''}`);
      changes[k] = x;
    }
    if (!Object.keys(changes).length) throw err(400, 'nothing to change');
    writeConfig(changes);
    return { ...status(), restartNeeded: !!child && child.exit === null };
  }
  function checkAnswers(text) {
    if (typeof text !== 'string') throw err(400, 'text must be a string');
    if (Buffer.byteLength(text) > ANSWERS_MAX) throw err(413, `answers.yml is limited to ${ANSWERS_MAX} bytes`);
    let doc; try { doc = yaml.load(text); } catch (e) { throw err(400, `not valid YAML: ${String(e.message).split('\n')[0]}`); }
    if (doc == null) return;
    if (typeof doc !== 'object' || Array.isArray(doc)) throw err(400, 'answers.yml must be a mapping with identity, standard and custom');
    for (const k of Object.keys(doc)) if (!['identity', 'standard', 'custom'].includes(k)) throw err(400, `unknown section "${k}" (identity, standard, custom)`);
    for (const k of ['identity', 'standard']) if (doc[k] != null && (typeof doc[k] !== 'object' || Array.isArray(doc[k]))) throw err(400, `${k} must be a mapping`);
    if (doc.custom != null && !Array.isArray(doc.custom)) throw err(400, 'custom must be a list of { match, answer }');
    (doc.custom ?? []).forEach((c, i) => {
      if (!c || typeof c !== 'object' || typeof c.match !== 'string' || !c.match) throw err(400, `custom[${i}] needs a match pattern`);
      try { new RegExp(c.match, 'i'); } catch { throw err(400, `custom[${i}].match is not a valid regular expression`); }
      if (c.answer == null || typeof c.answer === 'object') throw err(400, `custom[${i}] needs an answer (text)`);
    });
  }
  function saveAnswers(text) { checkAnswers(text); atomic(F.answers, text); return { ok: true, bytes: Buffer.byteLength(text) }; }

  // ───────────── http ─────────────
  async function route(req, res, url) {
    const p = url.pathname; if (!(p === '/api/autopilot' || p.startsWith('/api/autopilot/'))) return false;
    try {
      if (req.method === 'GET') {
        if (p === '/api/autopilot') return json(res, 200, status());
        if (p === '/api/autopilot/decisions') return json(res, 200, decisions({ status: url.searchParams.get('status') || undefined, limit: url.searchParams.get('limit'), offset: url.searchParams.get('offset') }));
        if (p === '/api/autopilot/needs-you') return json(res, 200, { items: needsYou() });
        if (p === '/api/autopilot/screens') return json(res, 200, { items: screens() });
        if (p === '/api/autopilot/answers') return json(res, 200, { text: answersText(), max: ANSWERS_MAX });
        if (p === '/api/autopilot/output') return json(res, 200, output(Number(url.searchParams.get('from')) || 0));
        const m = /^\/api\/autopilot\/screen\/([^/]+)$/.exec(p);
        if (m) {
          const { file, type } = screenFile(decodeURIComponent(m[1]));
          const bytes = readFileSync(file);
          res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox" });
          return res.end(bytes);
        }
        return json(res, 404, { error: 'not found' });
      }
      if (req.method === 'POST' && p === '/api/autopilot') {
        let body; try { body = JSON.parse(await readBody(req, 64 * 1024) || '{}'); } catch { return json(res, 400, { error: 'bad JSON' }); }
        if (!body || typeof body !== 'object') return json(res, 400, { error: 'bad JSON' });
        switch (body.op) {
          case 'start': return json(res, 200, start());
          case 'stop': return json(res, 200, stop());
          case 'once': return json(res, 200, once());
          case 'dry_run': return json(res, 200, setDryRun(body));
          case 'config': return json(res, 200, setConfig(body.values));
          case 'answers': return json(res, 200, saveAnswers(body.text));
          default: return json(res, 400, { error: 'unknown op' });
        }
      }
      return json(res, 405, { error: 'method not allowed' });
    } catch (e) { return json(res, e.code >= 400 && e.code < 600 ? e.code : 500, { error: e.message }); }
  }

  // The read-only view for MCP: nothing here starts, stops or changes anything.
  const summary = () => ({ status: status(), recent: decisions({ limit: 15 }).items, needsYou: needsYou().slice(0, 25) });
  return { route, summary, status };
}

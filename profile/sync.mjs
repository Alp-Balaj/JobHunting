#!/usr/bin/env node
/**
 * sync.mjs — move the pipeline's runtime state between this PC and the desk in the cloud.
 *
 *   node sync.mjs status   # what differs and which way it would travel; writes nothing
 *   node sync.mjs pull     # desk → here: every file only the desk changed since the last sync
 *   node sync.mjs push     # here → desk: every file only this side changed
 *   add --force to pull (the desk's copy wins) or push (yours wins) to settle the conflicts too
 *
 * Needs DESK_URL and DESK_PASSPHRASE (../.env is read). The set of files is deploy/state-paths.txt;
 * cv/out is rebuilt locally, never copied. One deletion travels: an application CV that was deleted
 * on one side, and is unchanged on the other since the last sync, is deleted there too. Nothing else
 * is ever deleted on either side.
 *
 * .sync-base.json (gitignored) remembers the hash of each file when the two sides last agreed. A
 * file that changed on one side only travels without asking. A file that changed on both, or that
 * differs with nothing on record, is a conflict and stays put until --force says whose copy wins.
 * One case settles itself: when the desk holds an older committed version of a file that is clean
 * in git here, the desk is simply behind, and the file counts as changed here.
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { bundle, unbundle, hashes, subset, compare, MONO } from './lib/state.mjs';
import { ROOT } from './lib/common.mjs';

const args = process.argv.slice(2);
const cmd = args.find((a) => !a.startsWith('--'));
const force = args.includes('--force');
const base = (process.env.DESK_URL || '').replace(/\/+$/, '');
const pass = process.env.DESK_PASSPHRASE || '';
if (!['status', 'pull', 'push'].includes(cmd)) { console.error('usage: node sync.mjs status|pull|push [--force]'); process.exit(2); }
if (!base || !pass) { console.error('set DESK_URL and DESK_PASSPHRASE (see ../.env.example)'); process.exit(2); }

const BASE_FILE = path.join(ROOT, '.sync-base.json');
const loadBase = () => { try { const b = JSON.parse(readFileSync(BASE_FILE, 'utf8')); return b.desk === base && b.files && typeof b.files === 'object' ? b.files : {}; } catch { return {}; } };
const saveBase = (files) => writeFileSync(BASE_FILE, JSON.stringify({ desk: base, syncedAt: new Date().toISOString(), files }, null, 1) + '\n');

const git = (...a) => { try { return execFileSync('git', a, { cwd: MONO, encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'] }); } catch { return null; } };
/** The commit that introduced `content` as an earlier version of a file that is clean in git here; null otherwise. */
function olderCommit(rel, content) {
  if (git('ls-files', '--error-unmatch', '--', rel) === null || git('status', '--porcelain', '--', rel) !== '') return null;
  let blob; try { blob = execFileSync('git', ['hash-object', '--stdin'], { cwd: MONO, input: content, encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'] }).trim(); } catch { return null; }
  let commit = null;
  for (const line of (git('log', '--format=@%h', '--raw', '--no-abbrev', '--', rel) || '').split('\n')) {
    if (line.startsWith('@')) commit = line.slice(1, 8);
    else if (line.startsWith(':') && line.split(/\s+/)[3] === blob) return commit;
  }
  return null;
}

async function login() {
  const r = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ passphrase: pass }) });
  if (!r.ok) { console.error(`login failed: HTTP ${r.status}`); process.exit(1); }
  const cookie = (r.headers.get('set-cookie') || '').split(';')[0];
  if (!cookie) { console.error('login returned no cookie'); process.exit(1); }
  return cookie;
}
async function fetchDesk(cookie) {
  const r = await fetch(`${base}/api/sync`, { headers: { cookie } });
  if (!r.ok) { console.error(`reading the desk failed: HTTP ${r.status}`); process.exit(1); }
  return r.json();
}

const cookie = await login();
const local = bundle();
const remote = await fetchDesk(cookie);
const L = hashes(local); const R = hashes(remote);
const known = loadBase();
const cmp = compare(L, R, known);
const note = {};
for (const [rel, st] of Object.entries(cmp)) {
  if (st !== 'conflict' || !(rel in (remote.files ?? {}))) continue;
  const c = olderCommit(rel, remote.files[rel]);
  if (c) { cmp[rel] = 'local-changed'; note[rel] = `the desk has the version from ${c}`; }
}
const of = (...states) => Object.keys(cmp).filter((rel) => states.includes(cmp[rel])).sort();
const outgoing = of('only-local', 'local-changed'); const incoming = of('only-remote', 'remote-changed'); const conflicts = of('conflict');
const dropThere = of('local-deleted'); const dropHere = of('remote-deleted');   // application CVs deleted on one side
const LABEL = { 'only-local': 'only here', 'local-changed': 'changed here', 'only-remote': 'only on the desk', 'remote-changed': 'changed on the desk', conflict: 'differs', 'local-deleted': 'deleted here', 'remote-deleted': 'deleted on the desk' };
/** One line per file; a folder with many of them (a scan's descriptions) is one line. */
const show = (rels) => {
  const dirs = new Map();
  for (const rel of rels) { const d = path.posix.dirname(rel); dirs.set(d, [...(dirs.get(d) ?? []), rel]); }
  for (const [d, list] of dirs) {
    if (list.length > 6) console.log(`    ${d}/  (${list.length} files)`);
    else for (const rel of list) console.log(`    ${rel}  (${note[rel] ?? LABEL[cmp[rel]]})`);
  }
};
const CONFLICT_HELP = 'changed on both sides, or never synced from this PC: `pull --force` takes the desk\'s copy, `push --force` sends yours';
/** Record that both sides now hold `rels` with these hashes. */
const agree = (rels, h) => { const next = { ...known }; for (const rel of [...of('same'), ...rels]) next[rel] = h[rel]; saveBase(next); };

if (cmd === 'status') {
  const v = await fetch(`${base}/api/version`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const head = (git('rev-parse', 'HEAD') || '').trim();
  console.log(`desk ${base} (state of ${remote.generatedAt})`);
  if (v?.commit) console.log(`  code: the desk runs ${v.short}${head ? (head === v.commit ? ', the same commit as here' : `, here is ${head.slice(0, 7)}: a push to main redeploys it`) : ''}`);
  console.log(`  ${of('same').length} of ${Object.keys(cmp).length} files are the same`);
  if (outgoing.length) { console.log(`  push would send ${outgoing.length}:`); show(outgoing); }
  if (dropThere.length) { console.log(`  push would delete ${dropThere.length} on the desk:`); show(dropThere); }
  if (incoming.length) { console.log(`  pull would take ${incoming.length}:`); show(incoming); }
  if (dropHere.length) { console.log(`  pull would delete ${dropHere.length} here:`); show(dropHere); }
  if (conflicts.length) { console.log(`  ${conflicts.length} in conflict, ${CONFLICT_HELP}:`); show(conflicts); }
  if (!outgoing.length && !incoming.length && !conflicts.length && !dropThere.length && !dropHere.length) console.log('  nothing to pull or push');
} else if (cmd === 'pull') {
  const take = [...incoming, ...(force ? conflicts : [])];
  if (take.length || dropHere.length) unbundle({ ...subset(remote, take), deleted: dropHere });
  agree([...take, ...dropHere], R);
  console.log(`pulled ${take.length} files from ${base} (desk state of ${remote.generatedAt})`);
  if (dropHere.length) { console.log(`  deleted ${dropHere.length} here, as on the desk:`); show(dropHere); }
  if (outgoing.length || dropThere.length) console.log(`  ${outgoing.length + dropThere.length} are newer, new or deleted here and were left alone; push sends them`);
  if (!force && conflicts.length) { console.log(`  ${conflicts.length} left alone, ${CONFLICT_HELP}:`); show(conflicts); }
} else {
  const send = [...outgoing, ...(force ? conflicts : [])];
  const moved = [...send, ...dropThere];
  if (moved.length) {
    const r = await fetch(`${base}/api/sync`, { method: 'PUT', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ ...subset(local, send), deleted: dropThere }) });
    const body = await r.json().catch(() => ({}));
    if (!r.ok) { console.error(`push failed: HTTP ${r.status} ${body.error || ''}`); process.exit(1); }
  }
  // Read it back: a file the desk did not store byte for byte is reported, and not recorded as agreed.
  const stored = moved.length ? hashes(await fetchDesk(cookie)) : {};
  const damaged = send.filter((rel) => stored[rel] !== L[rel]);
  const kept = dropThere.filter((rel) => stored[rel] !== undefined);
  agree(moved.filter((rel) => !damaged.includes(rel) && !kept.includes(rel)), L);
  console.log(`pushed ${send.length} files to ${base}`);
  if (dropThere.length) { console.log(`  deleted ${dropThere.length - kept.length} on the desk, as here:`); show(dropThere.filter((rel) => !kept.includes(rel))); }
  if (incoming.length || dropHere.length) console.log(`  ${incoming.length + dropHere.length} are newer, new or deleted on the desk and were left alone; pull takes them`);
  if (!force && conflicts.length) { console.log(`  ${conflicts.length} left alone, ${CONFLICT_HELP}:`); show(conflicts); }
  if (kept.length) { console.error(`the desk still has ${kept.length} file(s) deleted here. It runs code from before deletions travelled: push to main so it redeploys, then push again:`); for (const rel of kept) console.error(`    ${rel}`); }
  if (damaged.length) { console.error(`the desk did not store ${damaged.length} file(s) intact; push again:`); for (const rel of damaged) console.error(`    ${rel}`); }
  if (kept.length || damaged.length) process.exit(1);
}

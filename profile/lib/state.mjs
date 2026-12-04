// The pipeline's runtime state as one bundle, so the PC and a desk in the cloud can exchange it.
// The set of paths is deploy/state-paths.txt (shared with the container entrypoint). Text files
// travel, plus the frozen PDFs in cv/sent (those exist only where an application was marked sent
// and cannot be rebuilt) and the master CV in cv/master (uploaded, not built). PDFs and LaTeX scratch
// in cv/out are rebuilt wherever they are needed.
// One deletion travels: an application CV removed on one side goes on the other (`deletable`).
import { readFileSync, writeFileSync, existsSync, readdirSync, statSync, mkdirSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { ROOT } from './common.mjs';

export const MONO = path.resolve(ROOT, '..');
const TEXT = /\.(json|md|ya?ml|tex|txt)$/i;
const BINARY = /^cv\/(sent\/[^/]+|master\/[^/]+)\.pdf$/i;
const MAX_FILE = 4 * 1024 * 1024;

/** [{ rel, dir, seedNew, local }] from deploy/state-paths.txt, rel with forward slashes and no trailing slash. */
export function statePaths() {
  const f = path.join(MONO, 'deploy', 'state-paths.txt');
  return readFileSync(f, 'utf8').split(/\r?\n/)
    .map((l) => l.replace(/#.*/, '').trim()).filter(Boolean)
    .map((l) => { const [p, ...flags] = l.split(/\s+/); return { rel: p.replace(/\/+$/, ''), dir: p.endsWith('/'), seedNew: flags.includes('seed-new'), local: flags.includes('local') }; });
}

function walk(abs, rel, out) {
  for (const name of readdirSync(abs)) {
    const a = path.join(abs, name); const r = `${rel}/${name}`;
    const st = statSync(a);
    if (st.isDirectory()) walk(a, r, out);
    else if (!st.isFile() || st.size > MAX_FILE) continue;
    else if (TEXT.test(name)) out.files[r] = readFileSync(a, 'utf8');
    else if (BINARY.test(r)) out.binary[r] = readFileSync(a).toString('base64');
  }
}

/** { generatedAt, files: { 'profile/skills.yml': '...', ... }, binary: { 'cv/sent/acme-2026-11-05.pdf': '<base64>' } } */
export function bundle() {
  const out = { files: {}, binary: {} };
  for (const { rel, dir, local } of statePaths()) {
    if (local) continue; // volume-only state (autopilot log, screens): never travels
    const abs = path.join(MONO, rel);
    if (!existsSync(abs)) continue;
    if (dir) walk(abs, rel, out);
    else if (TEXT.test(rel)) out.files[rel] = readFileSync(abs, 'utf8');
  }
  return { generatedAt: new Date().toISOString(), ...out };
}

/** Is this bundle key inside the state set? Rejects anything that could escape it. */
export function allowed(rel, kind = 'text') {
  if (typeof rel !== 'string' || !(kind === 'binary' ? BINARY : TEXT).test(rel) || rel.includes('\\') || rel.startsWith('/')) return false;
  if (rel.split('/').some((seg) => seg === '' || seg === '.' || seg === '..')) return false;
  return statePaths().some((p) => !p.local && (p.dir ? rel.startsWith(p.rel + '/') : rel === p.rel));
}

/**
 * The one kind of file whose deletion travels: an application CV, which the desk can delete. Anything
 * else that is missing on one side is simply sent there, as before.
 */
export const deletable = (rel) => /^cv\/applications\/[^/]+\.tex$/.test(rel);

/**
 * Write a bundle's files into place, overwriting. `deleted` lists application CVs to remove, with
 * what was built from them; nothing else is ever deleted. Returns the paths written.
 */
export function unbundle(b) {
  const files = b?.files;
  if (!files || typeof files !== 'object') throw new Error('bundle has no files');
  const binary = b.binary && typeof b.binary === 'object' ? b.binary : {};
  const gone = Array.isArray(b.deleted) ? b.deleted : [];
  for (const rel of gone) if (!allowed(rel) || !deletable(rel)) throw new Error(`refusing to delete ${rel}`);
  for (const [kind, set] of [['text', files], ['binary', binary]]) {
    for (const [rel, content] of Object.entries(set)) {
      if (!allowed(rel, kind)) throw new Error(`refusing to write outside the state set: ${rel}`);
      if (typeof content !== 'string' || content.length > MAX_FILE * (kind === 'binary' ? 1.4 : 1)) throw new Error(`bad content for ${rel}`);
    }
  }
  const written = [];
  for (const [rel, content] of [...Object.entries(files), ...Object.entries(binary).map(([rel, b64]) => [rel, Buffer.from(b64, 'base64')])]) {
    const abs = path.join(MONO, rel);
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, content);
    written.push(rel);
  }
  for (const rel of gone) {
    rmSync(path.join(MONO, rel), { force: true });
    const out = path.join(MONO, 'cv', 'out'); const stem = `${path.basename(rel, '.tex')}.`;
    if (existsSync(out)) for (const n of readdirSync(out)) if (n.startsWith(stem)) rmSync(path.join(out, n), { force: true });
  }
  return written;
}

/** { rel: sha256 } over everything in a bundle. */
export function hashes(b) {
  const h = {};
  for (const [rel, content] of [...Object.entries(b?.files ?? {}), ...Object.entries(b?.binary ?? {})]) h[rel] = createHash('sha256').update(content).digest('hex');
  return h;
}

/** The part of a bundle named by `rels`. */
export function subset(b, rels) {
  const out = { generatedAt: b.generatedAt, files: {}, binary: {} };
  for (const rel of rels) {
    if (b.files && rel in b.files) out.files[rel] = b.files[rel];
    else if (b.binary && rel in b.binary) out.binary[rel] = b.binary[rel];
  }
  return out;
}

/**
 * Compare this side with the other, given the hashes recorded when the two last agreed (`base`).
 * Returns { rel: 'same' | 'only-local' | 'only-remote' | 'local-changed' | 'remote-changed' | 'conflict'
 * | 'local-deleted' | 'remote-deleted' }.
 * A file that differs on both sides from the base, or that has no base entry, is a conflict:
 * nothing here says which copy is the newer one, so neither direction overwrites it unasked.
 * A deletable file that one side no longer has, and the other still holds as last agreed, was
 * deleted; had the other side changed it since, it would travel back instead.
 */
export function compare(local, remote, base = {}) {
  const out = {};
  for (const rel of new Set([...Object.keys(local), ...Object.keys(remote)])) {
    const l = local[rel]; const r = remote[rel]; const b = base[rel];
    const kept = b !== undefined && deletable(rel);
    out[rel] = l === r ? 'same'
      : l === undefined ? (kept && r === b ? 'local-deleted' : 'only-remote')
      : r === undefined ? (kept && l === b ? 'remote-deleted' : 'only-local')
      : b !== undefined && l === b ? 'remote-changed' : b !== undefined && r === b ? 'local-changed' : 'conflict';
  }
  return out;
}

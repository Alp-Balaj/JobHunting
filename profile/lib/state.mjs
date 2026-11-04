// The pipeline's runtime state as one bundle, so the PC and a desk in the cloud can exchange it.
// The set of paths is deploy/state-paths.txt (shared with the container entrypoint). Only text
// files travel: PDFs and LaTeX scratch in cv/out are rebuilt wherever they are needed.
import { readFileSync, writeFileSync, existsSync, readdirSync, statSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from './common.mjs';

export const MONO = path.resolve(ROOT, '..');
const TEXT = /\.(json|md|ya?ml|tex|txt)$/i;
const MAX_FILE = 4 * 1024 * 1024;

/** [{ rel, dir }] from deploy/state-paths.txt, rel with forward slashes and no trailing slash. */
export function statePaths() {
  const f = path.join(MONO, 'deploy', 'state-paths.txt');
  return readFileSync(f, 'utf8').split(/\r?\n/)
    .map((l) => l.replace(/#.*/, '').trim()).filter(Boolean)
    .map((p) => ({ rel: p.replace(/\/+$/, ''), dir: p.endsWith('/') }));
}

function walk(abs, rel, out) {
  for (const name of readdirSync(abs)) {
    const a = path.join(abs, name); const r = `${rel}/${name}`;
    const st = statSync(a);
    if (st.isDirectory()) walk(a, r, out);
    else if (st.isFile() && TEXT.test(name) && st.size <= MAX_FILE) out[r] = readFileSync(a, 'utf8');
  }
}

/** { generatedAt, files: { 'profile/skills.yml': '...', ... } } */
export function bundle() {
  const files = {};
  for (const { rel, dir } of statePaths()) {
    const abs = path.join(MONO, rel);
    if (!existsSync(abs)) continue;
    if (dir) walk(abs, rel, files);
    else if (TEXT.test(rel)) files[rel] = readFileSync(abs, 'utf8');
  }
  return { generatedAt: new Date().toISOString(), files };
}

/** Is this bundle key inside the state set? Rejects anything that could escape it. */
export function allowed(rel) {
  if (typeof rel !== 'string' || !TEXT.test(rel) || rel.includes('\\') || rel.startsWith('/')) return false;
  if (rel.split('/').some((seg) => seg === '' || seg === '.' || seg === '..')) return false;
  return statePaths().some((p) => (p.dir ? rel.startsWith(p.rel + '/') : rel === p.rel));
}

/** Write a bundle's files into place. Overwrites, never deletes. Returns the paths written. */
export function unbundle(b) {
  const files = b?.files;
  if (!files || typeof files !== 'object') throw new Error('bundle has no files');
  const written = [];
  for (const [rel, content] of Object.entries(files)) {
    if (!allowed(rel)) throw new Error(`refusing to write outside the state set: ${rel}`);
    if (typeof content !== 'string' || content.length > MAX_FILE) throw new Error(`bad content for ${rel}`);
    const abs = path.join(MONO, rel);
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, content);
    written.push(rel);
  }
  return written;
}

// Targeted text edits to skills.yml that keep its comments intact (js-yaml dump would drop them).
// Each skill is a `  - id: <id>` block of 4-space-indented lines; we only touch lines inside that block.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from './common.mjs';

const FILE = path.join(ROOT, 'skills.yml');

function blockRange(lines, id) {
  const start = lines.findIndex((l) => l === `  - id: ${id}`);
  if (start < 0) throw new Error(`skills.yml: no skill with id ${id}`);
  let end = start + 1;
  while (end < lines.length && /^    \S/.test(lines[end])) end++;
  return [start, end];
}

/**
 * Set scalar fields and/or append evidence on one skill. Returns the new text.
 *   editSkill('kafka', { set: { state: 'have', tier: 'kafka' }, addEvidence: ['https://...'], unset: ['confirm'] })
 */
export function editSkill(id, { set = {}, addEvidence = [], unset = [] } = {}, { write = true } = {}) {
  const text = readFileSync(FILE, 'utf8');
  const lines = text.split('\n');
  const [start, end] = blockRange(lines, id);
  let block = lines.slice(start, end);

  for (const key of unset) block = block.filter((l) => !l.startsWith(`    ${key}:`));
  for (const [key, val] of Object.entries(set)) {
    const line = `    ${key}: ${val}`;
    const i = block.findIndex((l) => l.startsWith(`    ${key}:`));
    if (i >= 0) block[i] = line; else block.push(line);
  }
  if (addEvidence.length) {
    const i = block.findIndex((l) => l.startsWith('    evidence:'));
    const current = i >= 0 ? parseFlowList(block[i].slice('    evidence:'.length)) : [];
    const merged = [...new Set([...current, ...addEvidence])];
    const line = `    evidence: [${merged.map(quoteIfNeeded).join(', ')}]`;
    if (i >= 0) block[i] = line; else block.push(line);
  }
  const out = [...lines.slice(0, start), ...block, ...lines.slice(end)].join('\n');
  if (write) writeFileSync(FILE, out);
  return out;
}

function parseFlowList(s) {
  const t = s.trim();
  if (!t.startsWith('[')) return [];
  const inner = t.slice(1, t.lastIndexOf(']'));
  return inner.split(',').map((x) => x.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
}

function quoteIfNeeded(s) {
  return /[:#,\[\]{}&*!|>'"%@`]/.test(s) || /\s/.test(s) ? JSON.stringify(s) : s;
}

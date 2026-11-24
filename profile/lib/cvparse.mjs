// Reads one application CV (cv/applications/<slug>.tex) and works out what it actually prints:
// which bullets of which content blocks, which skills rows, which headline, summary and wanted ids.
// Mirrors the TeX macros in cv/preamble.tex (\tb, \wanted, \trimbullets, \maxbullets, \keepbullets,
// \orderbullets). Static reading only: no TeX run, no network, no imports beyond node builtins.
import { readFileSync } from 'node:fs';
import path from 'node:path';

// Drop a % comment, but not an escaped \%.
function stripComment(line) {
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '\\') { i++; continue; }
    if (line[i] === '%') return line.slice(0, i);
  }
  return line;
}

// Read a {balanced} argument starting at pos (which must be '{'). \{ and \} are text.
function readArg(text, pos) {
  let i = pos + 1;
  for (let depth = 1; i < text.length;) {
    const c = text[i];
    if (c === '\\') { i += 2; continue; }
    if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return { value: text.slice(pos + 1, i), end: i + 1 };
    i++;
  }
  return null;
}

function skipWs(text, pos) {
  while (pos < text.length && /\s/.test(text[pos])) pos++;
  return pos;
}

// Text for comparison and display: TeX escapes and simple wrappers (\texttt{x}) removed, whitespace collapsed.
export function normText(s) {
  let out = s.replace(/\s+/g, ' ').trim();
  let prev;
  do { prev = out; out = out.replace(/\\[a-zA-Z]+\{([^{}]*)\}/g, '$1'); } while (out !== prev);
  return out.replace(/\\([#%&_$\\{}])/g, '$1').replace(/\s+/g, ' ').trim();
}

const splitIds = (s) => s.split(',').map((x) => x.trim()).filter(Boolean);

// Lines with comments removed; newlines kept so blank lines still mean paragraph breaks.
function codeText(raw) {
  return raw.split('\n').map(stripComment).join('\n');
}

// Bullets of a content block: \tb{ids}{text} (tagged, idx counts \tb only, like the macro)
// and plain \item (untagged, always prints).
function scanBlockBullets(code) {
  const entries = [];
  const re = /\\(tb|item)(?![a-zA-Z])/g;
  let m; let tbIdx = 0;
  while ((m = re.exec(code))) {
    if (m[1] === 'tb') {
      const a = readArg(code, skipWs(code, re.lastIndex));
      if (!a) break;
      const b = readArg(code, skipWs(code, a.end));
      if (!b) break;
      tbIdx++;
      entries.push({ kind: 'tb', idx: tbIdx, tags: splitIds(a.value), text: normText(b.value) });
      re.lastIndex = b.end;
    } else {
      const next = /\\item(?![a-zA-Z])|\\end\{/g;
      next.lastIndex = re.lastIndex;
      const n = next.exec(code);
      const end = n ? n.index : code.length;
      entries.push({ kind: 'item', idx: null, tags: [], text: normText(code.slice(re.lastIndex, end)) });
      re.lastIndex = end;
    }
  }
  return entries;
}

function readSkillRows(code) {
  const rows = [];
  const re = /\\skillrow(?![a-zA-Z])/g;
  let m;
  while ((m = re.exec(code))) {
    const label = readArg(code, skipWs(code, re.lastIndex));
    if (!label) break;
    const items = readArg(code, skipWs(code, label.end));
    if (!items) break;
    rows.push({ label: normText(label.value), items: splitIds(normText(items.value)) });
    re.lastIndex = items.end;
  }
  return rows;
}

function blockKind(block) {
  if (block.startsWith('content/experience/')) return 'experience';
  if (block.startsWith('content/projects/')) return 'project';
  return 'other';
}

// Which bullets of a block print, given the application's state at the \input.
// keep: 1-based tagged indices, printed in page order. order: same set in the listed order.
// Otherwise: tagged bullets pass the trim filter (if on) and the cap (if set, first N printing).
// Untagged \item bullets always print.
function printedBullets(entries, state) {
  const { trim, wanted, max, keep, order } = state;
  if (keep || order) {
    const tagged = new Map(entries.filter((e) => e.kind === 'tb').map((e) => [e.idx, e]));
    const items = entries.filter((e) => e.kind === 'item');
    if (order) {
      return [...order.map((i) => tagged.get(i)).filter(Boolean), ...items];
    }
    return entries.filter((e) => (e.kind === 'item') || keep.has(e.idx));
  }
  const out = [];
  for (const e of entries) {
    if (e.kind === 'item') { out.push(e); continue; }
    if (trim && !e.tags.some((t) => wanted.has(t))) continue;
    if (max > 0 && out.filter((x) => x.kind === 'tb').length >= max) continue;
    out.push(e);
  }
  return out;
}

export function parseApplication(file, cvRoot) {
  const raw = readFileSync(file, 'utf8');
  const code = codeText(raw);
  const slug = path.basename(file, '.tex');

  const state = { trim: false, wanted: new Set(), max: 0, keep: null, order: null };
  const wantedList = [];
  let headline = '';
  const skillRows = [];
  const blocks = [];
  let summary = '';

  const re = /\\(wanted|trimbullets|allbullets|maxbullets|keepbullets|orderbullets|input|headline|skillrow|section|project|begin\{bullets\})(?![a-zA-Z])/g;
  let inlineN = 0; let lastProject = '';
  let m;
  while ((m = re.exec(code))) {
    const cmd = m[1];
    if (cmd === 'begin{bullets}') {
      // Bullets written in the application file itself: a block too, printed under the same rules.
      const endAt = code.indexOf('\\end{bullets}', re.lastIndex);
      const segment = code.slice(re.lastIndex, endAt < 0 ? code.length : endAt);
      inlineN++;
      const bullets = printedBullets(scanBlockBullets(segment), { ...state }).map(({ idx, text, tags }) => ({ idx, text, tags }));
      const name = lastProject ? `inline: ${lastProject}` : `inline #${inlineN}`;
      blocks.push({ block: name, kind: lastProject ? 'project' : 'other', bullets, commented: false });
      re.lastIndex = endAt < 0 ? code.length : endAt + '\\end{bullets}'.length;
      lastProject = '';
      continue;
    }
    const argAt = skipWs(code, re.lastIndex);
    const arg = code[argAt] === '{' ? readArg(code, argAt) : null;
    if (cmd === 'trimbullets') state.trim = true;
    else if (cmd === 'allbullets') state.trim = false;
    else if (cmd === 'wanted' && arg) {
      state.wanted = new Set(splitIds(arg.value));
      wantedList.push(...splitIds(arg.value));
    } else if (cmd === 'maxbullets' && arg) state.max = parseInt(arg.value, 10) || 0;
    else if (cmd === 'keepbullets' && arg) state.keep = new Set(splitIds(arg.value).map(Number));
    else if (cmd === 'orderbullets' && arg) state.order = splitIds(arg.value).map(Number);
    else if (cmd === 'headline' && arg && !headline) headline = normText(arg.value);
    else if (cmd === 'skillrow') {
      const items = arg && readArg(code, skipWs(code, arg.end));
      if (arg && items) {
        skillRows.push({ label: normText(arg.value), items: splitIds(normText(items.value)) });
        re.lastIndex = items.end;
      }
    } else if (cmd === 'project' && arg) {
      lastProject = normText(arg.value);
    } else if (cmd === 'section' && arg && arg.value.trim() === 'Summary' && !summary) {
      const lines = code.slice(arg.end).replace(/^[^\n]*\n/, '').split('\n');
      const taken = [];
      for (const line of lines) {
        if (line.trim() === '' || /\\(wanted|section)(?![a-zA-Z])/.test(line)) break;
        taken.push(line.trim());
      }
      summary = normText(taken.join(' '));
    } else if (cmd === 'input' && arg && arg.value.startsWith('content/')) {
      const block = arg.value.trim();
      const keep = state.keep; const order = state.order;
      if (block === 'content/skills') {
        skillRows.push(...readSkillRows(codeText(readFileSync(path.join(cvRoot, block + '.tex'), 'utf8'))));
      }
      let entries = [];
      try {
        entries = scanBlockBullets(codeText(readFileSync(path.join(cvRoot, block + '.tex'), 'utf8')));
      } catch { /* missing block: prints nothing */ }
      const bullets = printedBullets(entries, { ...state, keep, order }).map(({ idx, text, tags }) => ({ idx, text, tags }));
      blocks.push({ block, kind: blockKind(block), bullets, commented: false });
      state.keep = null; state.order = null;
    }
  }

  // Commented-out \input lines: not in the CV, listed so the report can say so.
  for (const line of raw.split('\n')) {
    if (!line.trimStart().startsWith('%')) continue;
    const c = /\\input\{(content\/[^}]*)\}/.exec(line);
    if (c) blocks.push({ block: c[1].trim(), kind: blockKind(c[1].trim()), bullets: [], commented: true });
  }

  return { slug, headline, summary, wanted: [...new Set(wantedList)], blocks, skillRows };
}

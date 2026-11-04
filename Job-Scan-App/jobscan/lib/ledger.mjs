// @ts-check
/**
 * ledger.mjs — data/seen.json: when each posting was first and last seen.
 *
 * The boards' list endpoints are windows onto the latest N rows and half of
 * them carry no posting date, so without a ledger the scanner cannot say what
 * is new today, and a row vanishes the morning it falls out of the window.
 * The ledger gives every kept posting a `firstSeen`, lets `--since` work for
 * undated boards, and carries a recently seen posting for `retain_days` after
 * its board stopped listing it (marked, so nobody mistakes it for fresh).
 *
 * Shape: { version: 1, entries: { [dedupKey]: { firstSeen, lastSeen, job } } }
 * where `job` is the normalized posting as last seen. Entries not seen for
 * PRUNE_DAYS are dropped so the file stays small.
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';

export const PRUNE_DAYS = 90;
export const DEFAULT_RETAIN_DAYS = 7;
const DAY = 86_400_000;

export function loadLedger(file) {
  if (!existsSync(file)) return { version: 1, entries: {} };
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    if (parsed && typeof parsed === 'object' && parsed.entries && typeof parsed.entries === 'object') return parsed;
  } catch { /* corrupt ledger: start over rather than refuse to scan */ }
  return { version: 1, entries: {} };
}

export function saveLedger(file, ledger) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(ledger, null, 1));
}

/**
 * Fold this scan's kept postings into the ledger and return the rows to emit.
 *
 * @param {{version:number, entries:Record<string, any>}} ledger - mutated in place
 * @param {Map<string, any>} seen - dedupKey → normalized job, from this scan
 * @param {{ now?: number, retainDays?: number, pruneDays?: number }} [opts]
 * @returns {{ jobs: any[], newCount: number, carried: number, pruned: number }}
 */
export function applyLedger(ledger, seen, opts = {}) {
  const now = opts.now ?? Date.now();
  const retainDays = Number.isFinite(opts.retainDays) ? Number(opts.retainDays) : DEFAULT_RETAIN_DAYS;
  const pruneDays = opts.pruneDays ?? PRUNE_DAYS;
  const entries = ledger.entries;
  const jobs = [];
  let newCount = 0;

  for (const [key, job] of seen) {
    const prev = entries[key];
    const firstSeen = prev?.firstSeen ?? now;
    if (!prev) newCount++;
    const row = { ...job, firstSeen, lastSeen: now, seenToday: true };
    entries[key] = { firstSeen, lastSeen: now, job };
    jobs.push(row);
  }

  let carried = 0;
  let pruned = 0;
  for (const [key, e] of Object.entries(entries)) {
    if (seen.has(key)) continue;
    if (!e || !Number.isFinite(e.lastSeen)) { delete entries[key]; pruned++; continue; }
    const age = now - e.lastSeen;
    if (age > pruneDays * DAY) { delete entries[key]; pruned++; continue; }
    if (retainDays > 0 && age <= retainDays * DAY && e.job?.url && e.job?.title) {
      jobs.push({ ...e.job, firstSeen: e.firstSeen ?? e.lastSeen, lastSeen: e.lastSeen, seenToday: false });
      carried++;
    }
  }

  return { jobs, newCount, carried, pruned };
}

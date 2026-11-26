// @ts-check
/**
 * manual.mjs — data/manual.json: postings added by hand (add-job.mjs, "Add posting" on the desk).
 *
 * A listing on a company's own site has no board behind it, so no scan would ever find it. The
 * rows kept here are folded into every scan after the boards. They skip the profile filters,
 * because Alp picked each one himself, and from there they are ordinary rows: numbered, matched
 * by the gap analysis, usable by tailor.mjs. A hand-added row is in every scan, so it is never
 * marked gone; `add-job.mjs <url> --remove` takes it out. add-job.mjs does not add a posting
 * the scan already lists, so an entry here is one the boards did not have when it was added.
 *
 * Shape: { version: 1, jobs: [{ title, company, location, url, addedAt }] }
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { dedupKey, titleKey, titleBase, locationsCompatible } from './filter.mjs';

export const MANUAL_SOURCE = 'manual';
export const MANUAL_NAME = 'Added by hand';

export function loadManual(file) {
  if (!existsSync(file)) return [];
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    return Array.isArray(parsed?.jobs) ? parsed.jobs.filter((j) => j?.url && j?.title) : [];
  } catch { return []; }
}

export function saveManual(file, jobs) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ version: 1, jobs }, null, 1));
}

/** A stored entry as the row shape the scan works with. */
export function manualRow(j) {
  return {
    title: String(j.title).trim(), company: String(j.company || '').trim(), location: String(j.location || '').trim(),
    url: j.url, source: MANUAL_SOURCE, postedAt: null, salary: null, description: '',
  };
}

/** The ledger and dedup key of a hand-added posting: its URL, tracking parameters stripped. */
export const manualKey = (j) => dedupKey(manualRow(j), null);

/** Add or replace (same URL) one entry. Returns the new list. */
export function upsertManual(jobs, entry) {
  const key = manualKey(entry);
  const prev = jobs.find((j) => manualKey(j) === key);
  return [...jobs.filter((j) => j !== prev), { ...entry, addedAt: prev?.addedAt ?? entry.addedAt }];
}

export const removeManual = (jobs, url) => jobs.filter((j) => manualKey(j) !== manualKey({ url, title: '-' }));

/** The dedupKey of the row standing for this titleKey: exact, else same company+title with a compatible location (as scan.mjs). */
function titleTwin(byTitle, tkey) {
  if (!tkey) return null;
  if (byTitle.has(tkey)) return byTitle.get(tkey);
  const base = titleBase(tkey);
  for (const [k, v] of byTitle) if (titleBase(k) === base && locationsCompatible(k, tkey)) return v;
  return null;
}

/**
 * Fold the hand-added postings into a scan's rows. Each keeps its own row and its own link. When
 * a board lists the same opening (same URL, or same company and title), the board's row is
 * absorbed: its description, date and salary carry over and its link is remembered on the row.
 *
 * @param {Map<string, any>} seen - dedupKey → normalized job, mutated
 * @param {Map<string, string>} byTitle - titleKey → dedupKey, mutated
 * @param {any[]} manual - entries from data/manual.json
 * @returns {{ kept: number, merged: number, absorbed: string[] }} absorbed: the dedupKeys of board
 *   rows that gave way, for the caller to drop from the ledger so they are not carried as gone
 */
export function mergeManual(seen, byTitle, manual) {
  let kept = 0; let merged = 0; const absorbed = [];
  for (const entry of manual) {
    const row = manualRow(entry);
    const key = manualKey(entry);
    const tkey = titleKey(row, null);
    const twinKey = seen.has(key) ? key : titleTwin(byTitle, tkey);
    const twin = twinKey ? seen.get(twinKey) : null;
    if (twin && twin.source !== MANUAL_SOURCE) {
      row.alsoAt = [...(twin.url !== row.url ? [{ url: twin.url, source: twin.source }] : []), ...(twin.alsoAt ?? [])];
      row.description = twin.description || ''; row.postedAt = twin.postedAt ?? null; row.salary = twin.salary ?? null;
      if (twinKey !== key) { seen.delete(twinKey); absorbed.push(twinKey); }
      merged++;
    } else if (twin) continue; // the same posting entered twice by hand: the first stands
    seen.set(key, row);
    if (tkey) byTitle.set(tkey, key);
    kept++;
  }
  return { kept, merged, absorbed };
}

// applications.yml: one entry per application CV that tailor.mjs produced, with the skills it committed
// to learning. targets.json is the same data in the shape brian-brennt shows ("Before the interview").
import { readFileSync, writeFileSync, existsSync, copyFileSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import * as yaml from 'js-yaml';
import { ROOT, loadSkills, repoPath, todayStr } from './common.mjs';
import { hasPack, tierIdFor } from './packs.mjs';
import { publishFeed } from './brennt.mjs';

const FILE = path.join(ROOT, 'applications.yml');
export const STATUSES = ['drafted', 'sent', 'interview', 'offer', 'rejected', 'withdrawn'];

export function loadApplications() {
  if (!existsSync(FILE)) return [];
  const doc = yaml.load(readFileSync(FILE, 'utf8'));
  return Array.isArray(doc?.applications) ? doc.applications : [];
}

export function saveApplications(apps) {
  const header = `# applications.yml — every application CV tailor.mjs produced, newest first.\n# status: ${STATUSES.join(' | ')}.  interview: YYYY-MM-DD once you have one; brian-brennt sprints toward the nearest.\n# committed: skills the posting named that were NOT 'have' when the CV was made. Each has a brian-brennt tier to beat before the interview.\n# Edit by hand or with: node track.mjs <slug> --status sent --interview 2026-11-20\n`;
  writeFileSync(FILE, header + yaml.dump({ applications: apps }, { lineWidth: 120, noRefs: true }));
}

export function upsertApplication(entry) {
  const apps = loadApplications().filter((a) => a.slug !== entry.slug);
  apps.unshift(entry);
  saveApplications(apps);
  return apps;
}

/**
 * Copy cv/out/<slug>.pdf to cv/sent/<slug>-<date>.pdf after checking it carries no placeholder, and
 * record it on the application (`sent`, `pdf`). Throws when there is no PDF or a placeholder is in it:
 * a CV with one of those was not sent, or should not have been.
 */
export function freezePdf(pipeline, a) {
  const cv = repoPath(pipeline, 'cv');
  const src = path.join(cv, 'out', `${a.slug}.pdf`);
  if (!existsSync(src)) throw new Error(`no PDF at cv/out/${a.slug}.pdf — build it first (cd cv && ./build.sh ${a.slug})`);
  let text = null;
  try { text = execFileSync('pdftotext', [src, '-'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch { /* no pdftotext here; skip the check */ }
  if (text !== null) {
    const found = [...new Set((text.match(/TODO|YOURHANDLE|YOURREPO|YOURAPP\.example/g) || []))];
    if (found.length) throw new Error(`cv/out/${a.slug}.pdf still has placeholders (${found.join(', ')}). Fix the .tex, rebuild, then mark it sent.`);
  } else {
    console.error('warning: pdftotext not found; could not check the PDF for placeholders');
  }
  const rel = `sent/${a.slug}-${todayStr()}.pdf`;
  mkdirSync(path.join(cv, 'sent'), { recursive: true });
  copyFileSync(src, path.join(cv, rel));
  a.sent = todayStr(); a.pdf = rel;
  return rel;
}

/** The game's view: open applications with their committed skills and whether a pack exists yet. */
export function buildTargets(pipeline) {
  const skills = loadSkills();
  const byId = new Map(skills.map((s) => [s.id, s]));
  const open = loadApplications().filter((a) => !['rejected', 'withdrawn', 'offer'].includes(a.status));
  return {
    generatedAt: new Date().toISOString(),
    applications: open.map((a) => ({
      slug: a.slug, company: a.company, title: a.title, url: a.url, status: a.status, created: a.created, interview: a.interview ?? null,
      skills: (a.committed ?? []).map((id) => {
        const s = byId.get(id);
        if (!s) return { id, name: id, state: 'unknown', tier: null, hasPack: false };
        return { id, name: s.name, state: s.state, tier: tierIdFor(s), hasPack: hasPack(pipeline, s) };
      }),
    })),
  };
}

/** Send targets.json to the game (local content dir and/or BRENNT_URL). Resolves to the destinations written. */
export function pushTargets(pipeline) {
  return publishFeed(pipeline, 'targets.json', buildTargets(pipeline));
}

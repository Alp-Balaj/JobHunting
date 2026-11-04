// applications.yml: one entry per application CV that tailor.mjs produced, with the skills it committed
// to learning. targets.json is the same data in the shape brian-brennt shows ("Before the interview").
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import * as yaml from 'js-yaml';
import { ROOT, repoPath, loadSkills } from './common.mjs';
import { hasPack, tierIdFor } from './packs.mjs';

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

export function pushTargets(pipeline) {
  const dst = path.join(repoPath(pipeline, 'intprep'), 'content', 'targets.json');
  if (!existsSync(path.dirname(dst))) throw new Error(`brian-brennt content dir not found at ${path.dirname(dst)}`);
  writeFileSync(dst, JSON.stringify(buildTargets(pipeline), null, 2) + '\n');
  return dst;
}

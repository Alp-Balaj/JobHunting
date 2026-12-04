// Record a confirmed submission in profile/applications.yml, the way track.mjs does (same lib): master CV, cv: null,
// no committed skills. The tracker's status for "sent" is `applied` (the old name `sent` maps to it).
import { loadPipeline, slugify, todayStr } from '../../profile/lib/common.mjs';
import { loadApplications, upsertApplication, touchStatus, freezePdf } from '../../profile/lib/applications.mjs';

export function recordApplied(job, idx, fit, haveIds) {
  const pipeline = loadPipeline();
  let slug = slugify(job.company || job.title);
  if (loadApplications().some((a) => a.slug === slug)) slug = `${slug}-${idx}`;
  const entry = {
    slug, company: job.company, title: job.title, url: job.url, source: job.source, posting: idx,
    created: todayStr(), status: 'saved', history: [{ status: 'saved', at: new Date().toISOString() }], interview: null,
    coverage: Math.round((fit.parts.skills ?? 0) * 100), cv: null, have: haveIds, committed: [],
    channel: 'company-site', note: `submitted by autopilot, fit ${fit.score}`,
  };
  touchStatus(entry, 'applied', { note: 'autopilot' });
  try { freezePdf(pipeline, entry); } catch (e) { console.error(`  (could not freeze the CV copy: ${e.message})`); }
  upsertApplication(entry);
  return slug;
}

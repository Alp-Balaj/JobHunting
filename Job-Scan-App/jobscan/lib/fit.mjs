// @ts-check
/**
 * fit.mjs — can Alp actually take this job from Kosovo? One tag per posting, with the reason.
 *
 * Layered on lib/eligibility.mjs (location + residence/authorisation phrases → the `apply` verdict).
 * This adds what that file does not read: Kosovo/Balkans named anywhere in the text, timezone-bound
 * roles, security clearance, and contractor/B2B/EOR friendliness. Pure, no network, no LLM.
 * Posting text is untrusted: it is matched against fixed patterns here and never acted on.
 *
 *   eligible  Kosovo is named (location, title or text), or the role is remote worldwide/anywhere
 *   likely    remote across Europe/EMEA/CET, or remote with no place stated but contractor/B2B/EOR
 *   unclear   remote, nothing says from where; or nothing decisive either way
 *   blocked   confined to elsewhere, on-site/hybrid elsewhere, clearance, Americas-bound hours
 *
 * Output per job (the field names the dashboard reads):
 *   eligibility          'eligible' | 'likely' | 'unclear' | 'blocked'
 *   eligibilityWhy       one-line reason
 *   eligibilitySignals   string[] of short tags, e.g. ['remote-worldwide','contractor','names-home']
 */

import { readFileSync, existsSync } from 'node:fs';
import * as yaml from 'js-yaml';
import { makeEligibility, resolveHome, dropSet as verdictDropSet, BOARD_DEFAULT_LOCATION } from './eligibility.mjs';
import { wordRe } from './filter.mjs';

export const TAGS = ['eligible', 'likely', 'unclear', 'blocked'];
export const TAG_RANK = { eligible: 0, likely: 1, unclear: 2, blocked: 3 };
export const DEFAULT_DROP_TAGS = ['blocked'];

const CLEARANCE_RE = /\b(?:security\s+clearance|(?:secret|top[- ]secret|ts\/sci|dod|government)\s+clearance|public\s+trust|itar|export[- ]control(?:led)?|must\s+be\s+(?:a\s+)?(?:us|u\.s\.)\s+(?:citizen|person))\b/i;
const KOSOVO_RE = /\b(kosovo|kosova|kosovë|pristina|prishtina|prishtinë|prishtine|prizren|western\s+balkans|balkans?|xk)\b/i;
const NEG_BEFORE_RE = /\b(?:not|no|except|excluding|outside)\b[^.\n]{0,30}$/i;

/** Timezone names → UTC offset in hours (standard time; good enough for a window test). */
const TZ_OFFSETS = { pst: -8, pdt: -7, pacific: -8, mst: -7, mdt: -6, mountain: -7, cst: -6, cdt: -5, central: -6, est: -5, edt: -4, eastern: -5, et: -5, pt: -8, ct: -6,
  gmt: 0, utc: 0, cet: 1, cest: 2, eet: 2, ist: 5.5, sgt: 8, jst: 9, aest: 10, aedt: 11, nzst: 12 };
const TZ_CONTEXT = /(?:overlap|working\s+hours|work(?:ing)?\s+(?:in|within|during|from)|time\s?zone|hours|availab\w+|between|within|aligned|core\s+hours|based\s+in)/i;
const TZ_TOKEN = /\b(?:(?:utc|gmt)\s*([+-])\s*(\d{1,2})(?::30)?|(pst|pdt|mst|mdt|cst|cdt|est|edt|pacific|mountain|eastern|central|cet|cest|eet|ist|sgt|jst|aest|aedt|nzst|gmt|utc))\b(?:\s*(?:time|timezone|time\s+zone|hours))?/gi;

/** Hours the posting binds the worker to, from "overlap with EST", "UTC-5", "Pacific time"; null = none stated. */
function timezoneBound(text, homeOffset, windowH) {
  for (const m of text.matchAll(TZ_TOKEN)) {
    const at = m.index ?? 0;
    const around = text.slice(Math.max(0, at - 60), at + m[0].length + 40);
    if (!TZ_CONTEXT.test(around)) continue;
    const off = m[1] ? Number(m[1] + m[2]) : TZ_OFFSETS[String(m[3]).toLowerCase()];
    if (off === undefined || Number.isNaN(off)) continue;
    // "CET/EST overlap" names both ends: that is a window, not a binding. Skip when home's own zone is also named nearby.
    if (/\b(?:cet|cest|eet|utc\s*\+\s*[12]|gmt\s*\+\s*[12]|europe)/i.test(around)) continue;
    if (Math.abs(off - homeOffset) > windowH) return { offset: off, quote: m[0].trim() };
  }
  return null;
}

/**
 * @param {any} profile parsed profile.yml
 * @returns {((job: any, entry?: any, text?: string) => { tag: string, why: string, signals: string[], verdict: string }) | null}
 */
export function makeFit(profile = {}) {
  const classify = makeEligibility(profile);
  const home = resolveHome(profile);
  if (!classify || !home) return null;
  const cfg = profile?.eligibility ?? {};
  const homeOffset = Number(cfg?.timezone?.utc_offset ?? 1);
  const windowH = Number(cfg?.timezone?.window_hours ?? 3);
  const list = (k) => (Array.isArray(cfg?.[k]) ? cfg[k].map((s) => String(s).toLowerCase()).filter(Boolean) : []);
  const accept = list('accept_signals');
  const block = list('block_signals');
  const homeTerms = home.terms.filter((t) => t.length > 3);

  return function fit(job, entry = {}, extraText = '') {
    const body = String(extraText || job.description || '');
    const merged = { ...job, description: body };
    const { verdict, why, flags } = classify(merged, entry);
    const signals = [];
    const stated = BOARD_DEFAULT_LOCATION.test(String(job.location ?? '')) ? '' : (job.location ?? '');   // a board default names no place
    const text = `${job.title ?? ''}\n${stated}\n${body}`.replace(/<[^>]+>/g, ' ').slice(0, 20_000);
    const lowText = text.toLowerCase();
    const b2b = flags.includes('contractor');   // B2B / contractor / EOR offered, and not ruled out by the posting
    if (b2b) signals.push('contractor');
    if (flags.includes('no-contractor')) signals.push('no-contractor');
    if (flags.includes('sponsorship')) signals.push('sponsorship');
    const out = (tag, reason, sig = []) => ({ tag, why: reason, signals: [...new Set([...sig, ...signals])], verdict });
    // Past the hard blockers: B2B-ok is a signal on any row that can be applied for, and what lifts the tag.
    const open = (tag, reason, sig = []) => {
      if (b2b) sig = [...sig, 'b2b-ok'];
      // "We do not hire contractors" / "employees only": without a work permit Alp can only be a contractor, so nothing past
      // names-home stays eligible or likely.
      if (flags.includes('no-contractor') && !sig.includes('names-home') && TAG_RANK[tag] < TAG_RANK.unclear) return out('unclear', `${reason}; but the posting hires employees only, no contractors`, sig);
      return out(tag, reason, sig);
    };

    const namesHomeInText = (() => {
      const m = KOSOVO_RE.exec(text);
      const termHit = homeTerms.some((t) => lowText.includes(t));
      if (m && !NEG_BEFORE_RE.test(text.slice(Math.max(0, m.index - 40), m.index))) return m[0];
      return termHit ? home.name : null;
    })();

    // Hard blockers read from the text: nothing here is overridden by "worldwide".
    const clearance = CLEARANCE_RE.exec(text);
    if (clearance) return out('blocked', `needs ${clearance[0].toLowerCase()}`, ['clearance']);
    const blocked = block.find((s) => lowText.includes(s));
    if (blocked) return out('blocked', `config block signal "${blocked}"`, ['config-block']);

    if (flags.includes('w2')) return out('blocked', 'W-2 only: US payroll employment, no contractors', ['no-contractor']);
    if (verdict === 'restricted') return out('blocked', why, ['restricted']);
    if (verdict === 'relocate') return out('blocked', `${why}; no remote option from ${home.name}`, ['onsite-elsewhere']);

    // In Kosovo but not remote: shown, tagged on-site, never eligible (Alp works remotely from Kosovo).
    if (verdict === 'home-onsite') return out('unclear', `${why}; on-site, Alp needs remote`, ['onsite-home']);

    const tz = timezoneBound(text, homeOffset, windowH);
    if (tz) return out('blocked', `hours bound to "${tz.quote}" (UTC${tz.offset >= 0 ? '+' : ''}${tz.offset}), outside ${home.name} ±${windowH}h`, ['timezone-bound']);

    const accepted = accept.find((s) => lowText.includes(s));
    if (verdict === 'home-remote') return open('eligible', why, ['names-home']);
    if (namesHomeInText) return open('eligible', `the posting names ${namesHomeInText}`, ['names-home']);
    if (accepted) return open('eligible', `config accept signal "${accepted}"`, ['config-accept']);

    if (verdict === 'open') {
      if (/worldwide|anywhere|world/i.test(why)) return open('eligible', why, ['remote-worldwide']);
      // Remote across Europe/the Balkans and B2B/contractor on offer: a contractor in Kosovo needs no permit.
      if (b2b) return open('eligible', `${why}; B2B/contractor offered`, ['remote-region']);
      return open('likely', why, ['remote-region']);
    }
    // unclear: remote, no place stated
    if (/\b(?:cet|cest|eet|emea|european?)\b[^.\n]{0,20}\b(?:time\s?zone|hours|overlap)|\b(?:time\s?zone|hours|overlap)[^.\n]{0,20}\b(?:cet|cest|eet|emea|europe)|\b(?:cet|cest|eet)\s*(?:[±+-]|\+\/-)\s*\d|\bemea\b|\beurope\b[^.\n]{0,12}\bnon[- ]?eu\b/i.test(text)) return open(b2b ? 'eligible' : 'likely', `${why}; European hours asked for${b2b ? ', B2B/contractor offered' : ''}`, ['remote-region']);
    if (b2b) return open('likely', `${why}; B2B/contractor/EOR offered, no residence or work-authorisation demand`, ['remote-unstated']);
    return open('unclear', why, ['remote-unstated']);
  };
}

/** Tags left out of the table: `eligibility.drop_tags`, default blocked only. */
export function dropTags(profile = {}) {
  const l = profile?.eligibility?.drop_tags;
  return new Set(Array.isArray(l) ? l.map((v) => String(v).toLowerCase()).filter((v) => TAGS.includes(v)) : DEFAULT_DROP_TAGS);
}

export { verdictDropSet };

/** Write a fit result onto a jobs.json row. */
export function stamp(job, r) {
  job.apply = r.verdict;
  job.eligibility = r.tag;
  job.eligibilityWhy = r.why;
  job.eligibilitySignals = r.signals;
  job.applyWhy = r.why;
  return job;
}

/** The fit classifier for config/profile.yml in `root` (the jobscan folder); null without a profile or a home. */
export function loadFit(root) {
  const file = `${root}/config/profile.yml`;
  if (!existsSync(file)) return null;
  try { return makeFit(yaml.load(readFileSync(file, 'utf8')) ?? {}); } catch { return null; }
}

// ── scoring: how well the stack fits, within the eligible rows ───────────────
// Separate from the eligibility tag above. It never changes `eligibility`, `eligibilityWhy` or
// `apply`. It writes `stackScore` and `stackHits`, and low-fit niches are appended to
// `eligibilitySignals` as 'low-fit:<niche>'. Pure, no network. Posting text is data, matched only.

const HOME_STACK = [
  ['dotnet', ['.net', 'dotnet', 'asp.net', 'c#', 'csharp']],
  ['angular', ['angular', 'angularjs']],
  ['typescript', ['typescript']],
  ['react', ['react', 'reactjs']],
  ['sql-server', ['sql server', 'mssql', 't-sql']],
  ['llm', ['llm', 'llms', 'large language model']],
  ['mcp', ['mcp', 'model context protocol']],
].map(([name, phrases]) => [name, phrases.map((p) => wordRe(p))]);

/** Off-stack niches: `title` phrases are checked in the title, `text` phrases in title and description. */
const LOW_FIT = [
  { name: 'dynamics', text: ['dynamics 365', 'dynamics crm', 'dynamics nav', 'dynamics ax', 'dynamics ce', 'dynamics f&o', 'microsoft dynamics'] },
  { name: 'business-central', text: ['business central'] },
  { name: 'sap', text: ['sap', 'sapui5', 'abap', 's/4hana'] },
  { name: 'power-bi', text: ['power bi', 'powerbi'] },
  { name: 'magento', text: ['magento'] },
  { name: 'servicenow', text: ['servicenow'] },
  { name: 'mobile-native', title: ['swift', 'swiftui', 'objective-c', 'kotlin', 'ios', 'iphone', 'android'],
    text: ['ios developer', 'ios engineer', 'android developer', 'android engineer', 'swift developer', 'kotlin developer', 'native ios', 'native android'] },
  { name: 'embedded', title: ['embedded', 'firmware', 'fpga', 'microcontroller', 'hardware engineer'],
    text: ['firmware', 'embedded c', 'embedded software', 'embedded systems', 'microcontroller', 'rtos', 'fpga'] },
  { name: 'kernel', title: ['kernel'], text: ['linux kernel', 'kernel developer', 'kernel engineer', 'kernel module', 'device driver'] },
].map((n) => ({
  name: n.name,
  title: (n.title ?? []).map((p) => wordRe(p)),
  text: (n.text ?? []).map((p) => wordRe(p)),
}));

// Go as the main language: a Go title, or a description that says "golang" or "Go developer" again and again.
const GO_TITLE_RE = /\bgolang\b|\bgo\b(?=\s+(?:developer|engineer|programmer|dev|backend|microservices?)\b)|\(go\)/i;
const GO_TEXT_RE = /\bgolang\b|\bgo\s+(?:developers?|engineers?|services?|microservices?|codebase|backend|language|stack|applications?|apps?|code|modules?)\b|\b(?:in|with|written in) go\b/gi;
const GO_TEXT_MIN = 3;

const NICHE_MAIN_MENTIONS = 3;
const BASE_SCORE = 50;
const PER_STACK_HIT = 10;
const MAX_STACK_HITS = 5;
const LOW_FIT_PENALTY = 50;

/**
 * Stack fit for one posting. `extraText` is an optional description that overrides job.description.
 * @returns {{ score: number, stackHits: string[], signals: string[], lowFit: boolean }}
 */
export function scoreFit(job = {}, extraText = '') {
  const title = String(job.title ?? '');
  const body = String(extraText || job.description || '').replace(/<[^>]+>/g, ' ').slice(0, 20_000);
  const both = `${title}\n${body}`;

  const stackHits = HOME_STACK.filter(([, res]) => res.some((re) => re.test(both))).map(([name]) => name);

  const signals = [];
  // A niche in the title always counts. From the description alone it counts only when no home-stack
  // skill is named, or when the niche is the main subject (3+ mentions): "integrate with SAP" in a C# role is not low-fit.
  for (const n of LOW_FIT) {
    const inTitle = n.title?.some((re) => re.test(title)) || n.text.some((re) => re.test(title));
    const bodyMentions = n.text.reduce((sum, re) => sum + (body.match(new RegExp(re.source, 'gi')) ?? []).length, 0);
    if (inTitle || (bodyMentions > 0 && (stackHits.length === 0 || bodyMentions >= NICHE_MAIN_MENTIONS))) signals.push(`low-fit:${n.name}`);
  }
  const goCount = (body.match(GO_TEXT_RE) ?? []).length;
  if (GO_TITLE_RE.test(title) || (goCount >= GO_TEXT_MIN && stackHits.length === 0)) signals.push('low-fit:go-only');

  const lowFit = signals.length > 0;
  const hits = Math.min(stackHits.length, MAX_STACK_HITS);
  const score = Math.max(0, BASE_SCORE + PER_STACK_HIT * hits - (lowFit ? LOW_FIT_PENALTY : 0));
  return { score, stackHits, signals, lowFit };
}

/** Write a scoreFit() result onto a jobs.json row: stackScore, stackHits, and low-fit tags in eligibilitySignals. */
export function stampScore(job, r) {
  job.stackScore = r.score;
  job.stackHits = r.stackHits;
  if (r.signals.length) job.eligibilitySignals = [...new Set([...(job.eligibilitySignals ?? []), ...r.signals])];
  return job;
}

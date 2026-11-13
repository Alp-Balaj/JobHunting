// The decisions tailor.mjs makes for one application, as pure functions so test.mjs can pin them down:
// what the headline says, how the summary reads, which spelling a skill prints in, which bullets a block
// keeps, and the steps a CV is shrunk through until it fits one page. Posting text is untrusted and only
// ever passes through here as data: it is cleaned of anything TeX would execute and then escaped.
import { CATEGORY_ORDER } from './common.mjs';

/** Posting text that may go onto the page: no backslashes or control characters, one space between words. */
export const safeText = (s) => String(s ?? '').replace(/[\\\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();

const SENIORITY = /\b(senior|sr\.?|junior|jr\.?|lead|principal|staff|head of|chief|intern(ship)?|trainee|graduate|entry[- ]level|mid[- ]level|mid|medior|experienced)\b/gi;
const ROLE_WORD = /\b(engineer|developer|programmer|architect|devops|sre|consultant|specialist|analyst|scientist|designer|tester|administrator|full[- ]?stack|back[- ]?end|front[- ]?end|software|web|cloud|platform|data|\.net|c#|java|python|node|typescript|react|angular)\b/i;

/**
 * The headline under the name mirrors the posting's title, which is the first thing an ATS and a recruiter
 * match on. Seniority words are dropped: the title names the role, the years in the summary say the level,
 * and nothing on the page claims a rank. Bracketed and trailing qualifiers ("(all genders)", "(m/w/d)",
 * "- Contract", "| Remote", "(Benelux)") go too. A title that does not read as a role falls back.
 */
export function roleTitle(postingTitle, fallback) {
  let t = safeText(postingTitle);
  t = t.replace(/[([{][^)\]}]*[)\]}]/g, ' ');            // (all genders), [Remote], {Berlin}
  t = t.split(/\s[-–—|/:•·]\s|,\s/)[0];                  // "Senior .NET Engineer - Contract" → first part
  t = t.replace(SENIORITY, ' ').replace(/\b(remote|hybrid|on-?site|freelance|contract|m\/w\/d|w\/m\/d|f\/m\/d|m\/f\/d|all genders)\b/gi, ' ');
  t = t.replace(/\s+/g, ' ').replace(/^[\s\-–—|/:,&]+|[\s\-–—|/:,&]+$/g, '').trim();
  if (t.length < 3 || t.length > 60 || !ROLE_WORD.test(t)) return safeText(fallback);
  return t;
}

/**
 * How a skill prints on this CV: in the posting's own words. gaps.mjs records every alias that matched
 * (`terms`). When one of them is the CV name or a spelling of it (postgres for PostgreSQL, RESTful for
 * REST APIs, Apache Kafka for Kafka) the name is already the posting's word and prints alone. When none
 * is ("SQL Server" for MSSQL, "JWT" for AuthN/AuthZ) the page shows both, the posting's first, so a
 * keyword gate finds the one it is looking for and a reader still sees the usual name. Practices keep
 * their name: "code reviews (Mentoring)" would read as a label, not a skill.
 */
export function postingLabel(skill, terms = []) {
  const name = String(skill.label ?? skill.name ?? '');
  if (['practices', 'testing', 'ai'].includes(skill.category)) return name;
  const bare = (s) => s.toLowerCase().replace(/\\/g, '').replace(/[^a-z0-9#+.]/g, '');
  const n = bare(name);
  const sameWord = (t) => !t || n.includes(t) || t.includes(n) || (t.length >= 4 && n.length >= 4 && t.slice(0, 4) === n.slice(0, 4));
  const clean = [...new Set(terms.map(safeText).filter((t) => t && t.length <= 24))];
  if (!clean.length || clean.some((t) => sameWord(bare(t)))) return name;
  const names = clean.filter((t) => !(/^[a-z]/.test(t) && !/[A-Z#./+0-9]/.test(t) && t.includes(' '))); // a lower-case phrase ("continuous integration") is prose, not a product name
  if (!names.length) return name;
  return `${names[0]} (${name})`; // aliases in skills.yml are listed canonical first, and gaps.mjs records them in that order
}

/**
 * Which of a block's tagged bullets print for this posting. Bullets are scored by how many wanted ids
 * they carry; the best `max` win, and if fewer than `min` answer the posting the first untagged-for-it
 * bullets fill in (content blocks list their bullets most important first), so no role goes bare.
 * Returns 1-based indices in page order, plus how many of them answer the posting.
 * `skip` (1-based indices) are bullets that repeat a line an earlier block already prints: they lose to
 * every other bullet, and print only when the block would otherwise go bare.
 */
export function pickBullets(tags, wantedIds, { min = 1, max = 4, skip = new Set() } = {}) {
  const scored = tags.map((ids, i) => ({ i: i + 1, score: ids.filter((id) => wantedIds.has(id)).length }));
  const fresh = scored.filter((b) => !skip.has(b.i));
  const hits = fresh.filter((b) => b.score > 0).sort((a, b) => b.score - a.score || a.i - b.i).slice(0, max);
  const chosen = new Set(hits.map((b) => b.i));
  const need = Math.min(min, tags.length);
  for (const b of fresh) { if (chosen.size >= need) break; chosen.add(b.i); }
  if (!chosen.size && scored.length) chosen.add(scored[0].i); // every bullet repeats something: one prints anyway
  return { keep: [...chosen].sort((a, b) => a - b), answering: hits.length };
}

/**
 * Whether two bullets say the same thing: most of the shorter one's words (filler aside) are in the other. Two roles
 * with the same stack list ("Built microservices using .NET Core, ASP.NET, SQL Server, ...") are the
 * case this exists for; on one page the second copy buys nothing and costs two lines.
 */
const FILLER = new Set(['and', 'the', 'with', 'for', 'using', 'via', 'from', 'through', 'into', 'that']);
export function nearDuplicate(a, b, threshold = 0.65) {
  const words = (s) => new Set(String(s).toLowerCase().replace(/\\[a-z]+/g, ' ').split(/[^a-z0-9#+.]+/).map((w) => w.replace(/\.+$/, '')).filter((w) => w.length > 2 && !FILLER.has(w)));
  const A = words(a); const B = words(b);
  const small = Math.min(A.size, B.size);
  if (small < 6) return false; // too short to call
  let shared = 0; for (const w of A) if (B.has(w)) shared++;
  return shared / small >= threshold;
}

/** Whole years since the earliest `from` in the history. Dates arrive as strings or, from yaml, as Dates. */
export function yearsOfExperience(history, now = new Date()) {
  const starts = (history || []).map((h) => Date.parse(String(h.from instanceof Date ? h.from.toISOString().slice(0, 10) : h.from))).filter(Number.isFinite);
  if (!starts.length) return 0;
  return Math.max(0, Math.floor((now - Math.min(...starts)) / (365.25 * 86_400_000)));
}

const isCurrent = (h) => /^(present|now|current)$/i.test(String(h.to ?? '')) || h.to == null;

/** How a practice reads in prose, as a noun phrase. Anything not listed prints as its lower-cased name. */
const PRACTICE_PHRASE = {
  microservices: 'microservice architectures', mentoring: 'mentoring and code reviews', 'unit-testing': 'unit testing',
  'e2e-testing': 'end-to-end testing', agile: 'Agile/Scrum delivery', cicd: 'CI/CD', 'system-design': 'system design',
  rest: 'REST API design', auth: 'authentication and authorisation', 'message-queues': 'message queues',
  'ai-agents': 'agentic AI workflows', 'llm-integration': 'LLM integration', security: 'application security',
};

const join = (xs) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);

/**
 * Two sentences from facts only: the role (the headline), the years, the posting's skills Alp has in the
 * posting's words, and the practices it asks for that his current roles are evidence of. Nothing it says
 * is not elsewhere on the page. `skills` are the evidenced `have` skills the posting names, each with
 * `label` already in the posting's spelling; `fallback` are the evidenced `have` skills to describe him by
 * when the posting names none (a title-only row).
 */
export function writeSummary({ role, years, skills, fallback = [], history = [] }) {
  const pool = skills.length ? skills : fallback;
  const byCat = (cats, n) => pool.filter((s) => cats.includes(s.category)).slice(0, n).map((s) => s.label);
  const langs = byCat(['languages', 'frontend'], 3);
  const stack = pool.filter((s) => ['backend', 'data', 'cloud', 'devops'].includes(s.category) && !langs.includes(s.label)).slice(0, 6).map((s) => s.label);
  const practices = pool.filter((s) => ['practices', 'testing', 'ai'].includes(s.category)).slice(0, 3).map((s) => PRACTICE_PHRASE[s.id] ?? String(s.name).toLowerCase());
  const yrs = years > 0 ? ` with ${years}+ years` : '';
  const first = `${role}${yrs}${langs.length ? ` of ${join(langs)} development` : ' of software development'}${stack.length ? `, working with ${join(stack)}` : ''}.`;
  const employers = history.filter(isCurrent).map((h) => h.employer).filter(Boolean);
  const where = employers.length ? `Currently at ${join(employers)}` : 'Currently';
  const second = practices.length ? ` ${where}, with ${join(practices)} as everyday work.` : employers.length ? ` ${where}.` : '';
  return first + second;
}

/**
 * The steps a CV is shrunk through until it fits one page: bullets per current role, per earlier role,
 * project slots with bullets per project, and from `wantedRowsOnly` on, only the Skills rows that hold
 * something the posting asks for. Level 0 is the full argument; each level cuts the least important
 * thing next. Every block keeps at least one bullet at every level.
 */
export const FIT_LEVELS = [
  { current: 4, earlier: 3, projects: 3, projectBullets: 2, wantedRowsOnly: false },
  { current: 3, earlier: 2, projects: 3, projectBullets: 2, wantedRowsOnly: false },
  { current: 3, earlier: 2, projects: 3, projectBullets: 1, wantedRowsOnly: false },
  { current: 3, earlier: 2, projects: 2, projectBullets: 1, wantedRowsOnly: true },
  { current: 2, earlier: 2, projects: 2, projectBullets: 1, wantedRowsOnly: true },
  { current: 2, earlier: 1, projects: 1, projectBullets: 1, wantedRowsOnly: true },
];

/**
 * The same steps for a CV that is allowed two pages (tailor.mjs --pages 2): page 1 is the summary,
 * employment and skills, page 2 the projects. It starts from everything and cuts until both pages hold.
 */
export const FIT_LEVELS_TWO_PAGES = [
  { current: 6, earlier: 4, projects: 4, projectBullets: 6, wantedRowsOnly: false },
  { current: 5, earlier: 3, projects: 4, projectBullets: 4, wantedRowsOnly: false },
  { current: 4, earlier: 2, projects: 4, projectBullets: 3, wantedRowsOnly: false },
  { current: 4, earlier: 2, projects: 3, projectBullets: 2, wantedRowsOnly: false },
];

export { isCurrent, CATEGORY_ORDER };

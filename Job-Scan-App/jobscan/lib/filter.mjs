// @ts-check
/**
 * filter.mjs — the pure half of scan.mjs: profile filters and dedup keys.
 *
 * Shared by scan.mjs and smoke-test.mjs so the tests exercise the real code
 * instead of a copy kept in sync by eye.
 */

export const lower = (s) => String(s ?? '').toLowerCase();

/** Substring match against any needle (case-insensitive). Empty needle list = match. */
export const anyMatch = (haystack, needles) =>
  !needles?.length || needles.some((n) => lower(haystack).includes(lower(n)));

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Title match. Needles of three characters or fewer ("api", "qa", "go", "rag",
 * "iot") match whole words only, so "api" does not hit "Capital" and "rag"
 * does not hit "storage". Longer needles are plain substrings. Case-insensitive.
 */
export function titleMatches(title, needles) {
  if (!needles?.length) return true;
  const t = lower(title);
  return needles.some((needle) => {
    const n = lower(needle).trim();
    if (!n) return false;
    if (n.length <= 3) return new RegExp(`(^|[^a-z0-9])${escapeRe(n)}([^a-z0-9]|$)`).test(t);
    return t.includes(n);
  });
}

/**
 * Location allowlist match. Needles of three characters or fewer are country
 * codes ("de", "pt", "eu", "cet"): they match only as an upper-case whole word,
 * so "PT" hits "Lisbon, PT" but "de" hits neither "Dresden" nor "Rio de
 * Janeiro". Longer needles are case-insensitive substrings, as before.
 */
export function locationMatches(location, needles) {
  if (!needles?.length) return true;
  const raw = String(location ?? '');
  const loc = raw.toLowerCase();
  return needles.some((needle) => {
    const n = String(needle ?? '').trim();
    if (!n) return false;
    if (n.length <= 3) return new RegExp(`(^|[^A-Za-z])${escapeRe(n.toUpperCase())}([^A-Za-z]|$)`).test(raw);
    return loc.includes(n.toLowerCase());
  });
}

export const REMOTE_RE = /remote|anywhere|worldwide|distributed|work from home/i;

/**
 * Build the keep() predicate for a profile's `filters:` block.
 *
 * Returns a function `(job, entry) => null | reason`: null means keep, a string
 * names the first rule that dropped the row ('title', 'title_exclude',
 * 'exclude', 'location'). The reason feeds the per-source tally in jobs.md, so
 * a board that keeps 0 of 300 rows is explainable rather than silent.
 *
 * `entry.remote_board: true` (portals.yml) says every posting on that board is
 * remote by definition, so an empty location counts as remote instead of
 * failing the location allowlist. A non-empty location on such a board is
 * still a candidate restriction ("USA", "Palo Alto") and is checked as usual.
 */
export function makeKeep(F = {}) {
  return function keep(job, entry = {}) {
    const blob = `${job.title} ${job.location} ${job.description ?? ''}`;

    if (F.title_include?.length && !titleMatches(job.title, F.title_include)) return 'title';
    if (F.title_exclude?.length && titleMatches(job.title, F.title_exclude)) return 'title_exclude';
    if (F.exclude?.length && anyMatch(blob, F.exclude)) return 'exclude';

    if (F.location_include?.length) {
      const location = String(job.location ?? '').trim();
      const remote =
        REMOTE_RE.test(`${location} ${job.title}`) ||
        (entry?.remote_board === true && location === '');
      if (!remote && !locationMatches(location, F.location_include)) return 'location';
    }
    return null;
  };
}

// ── dedup ────────────────────────────────────────────────────────────────────

/** Strip tracking params and trailing slashes so the same posting collapses. */
export function dedupKey(job, provider) {
  if (typeof provider?.dedupKey === 'function') {
    try {
      const k = provider.dedupKey(job);
      if (k) return `${provider.id}:${k}`;
    } catch { /* fall through to URL */ }
  }
  try {
    const u = new URL(job.url);
    u.hash = '';
    for (const p of [...u.searchParams.keys()]) {
      if (/^(utm_|ref|source|gh_src|lever-|src$)/i.test(p)) u.searchParams.delete(p);
    }
    return `${u.host}${u.pathname.replace(/\/+$/, '')}${u.search}`.toLowerCase();
  } catch {
    return lower(`${job.company}|${job.title}`);
  }
}

// Gender markers and similar decorations German and Austrian postings carry:
// "(m/w/d)", "(f/m/x)", "(all genders)", "(H/U/M/A/N)", "m|w|d".
const DECORATION_RE = /\((?:[a-z]\s*[/|]\s*)+[a-z]\)|\(all genders\)|\b(?:[a-z][/|]){1,5}[a-z]\b|\*in\b|:in\b/gi;
const LEGAL_RE = /\b(gmbh|ag|inc|llc|ltd|limited|ab|bv|b\.v\.|sa|s\.a\.|se|oy|as|aps|sp\. z o\.o\.|international|co|corp|corporation)\b\.?/gi;

/** "Senior Backend Developer (m/w/d) – Remote" → "seniorbackenddeveloperremote". */
export function normalizeTitle(title) {
  return lower(title).replace(DECORATION_RE, ' ').replace(/[^a-z0-9]+/g, '');
}

/** "Proxify AB" → "proxify"; "Lemon.io" → "lemonio". */
export function normalizeCompany(company) {
  return lower(company).replace(LEGAL_RE, ' ').replace(/[^a-z0-9]+/g, '');
}

const GENERIC_LOC_RE = /(remote|remotely|anywhere|worldwide|global|globally|hybrid|onsite|on-site|flexible|distributed|work from home|wfh|home ?office|the|of|and|or|in|based|eligible|only|region|area|office)/g;

/**
 * "Berlin, Germany" / "Germany - Berlin" → "berlin|germany" (words sorted, generic words dropped).
 * Empty for a bare "Remote" / "Worldwide" / unknown, which stays compatible with a row of the same
 * title that states no place.
 */
export function normalizeLocation(location) {
  const words = lower(location).replace(GENERIC_LOC_RE, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').split(' ').filter(Boolean);
  return [...new Set(words)].sort().join('|');
}

/**
 * Secondary dedup key: the same employer posting the same title on two boards
 * (or twice on one, under two URLs) is one opening. Returns null when the
 * company is unknown or is just the board's own name, because then two
 * different employers would collapse into each other.
 *
 * The normalised location is part of the key: one employer's "Software Engineer" in
 * Berlin and in Lisbon are two openings. Two boards writing the same place differently
 * ("Berlin, Germany" vs "Germany, Berlin") still merge; a bare "Remote" is empty here.
 */
export function titleKey(job, boardName) {
  const c = normalizeCompany(job.company);
  const t = normalizeTitle(job.title);
  if (!c || !t) return null;
  if (boardName && c === normalizeCompany(boardName)) return null;
  return `${c}|${t}|${normalizeLocation(job.location)}`;
}

/** A titleKey without its location part: "company|title". */
export const titleBase = (key) => (key ? key.split('|').slice(0, 2).join('|') : null);

/**
 * Whether two titleKeys' locations can be one posting seen from two boards: one states no
 * place, or one's words are all in the other's ("Kosovo" on a board vs "Pristina, Kosovo" on
 * the employer's own listing). "Berlin" vs "Lisbon" are not.
 */
export function locationsCompatible(a, b) {
  const la = String(a ?? '').split('|').slice(2).join('|');
  const lb = String(b ?? '').split('|').slice(2).join('|');
  if (!la || !lb) return true;
  const sa = new Set(la.split('|'));
  const sb = new Set(lb.split('|'));
  const [small, big] = sa.size <= sb.size ? [sa, sb] : [sb, sa];
  return [...small].every((w) => big.has(w));
}

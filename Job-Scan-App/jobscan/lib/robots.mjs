// @ts-check
/**
 * robots.mjs — which robots.txt rules apply to this scanner. Pure, no network.
 *
 * A robots.txt is a list of groups: one or more `User-agent:` lines, then the rules for those
 * agents. A rule binds only the agents its group names, so `User-agent: LinkedInBot` followed by
 * `Disallow: /` says nothing to anyone else. A crawler obeys the group that names it and, when
 * none does, the `*` group; it never combines the two.
 */

/** The product token the scanner's requests carry (user-agent.mjs). */
export const SCANNER_AGENT = 'career-ops';

/**
 * The rules that bind `agent`: its own group when the file has one, otherwise the `*` group.
 *
 * @param {string} text - a robots.txt
 * @param {string} [agent]
 * @returns {{ group: string | null, allow: string[], disallow: string[], sitemaps: string[] }}
 *   `group` is the agent line the rules came from (`null`: no group applies, everything is allowed).
 *   An empty `Disallow:` allows everything and is not listed.
 */
export function robotsRules(text, agent = SCANNER_AGENT) {
  /** @type {Array<{ agents: string[], allow: string[], disallow: string[] }>} */
  const groups = [];
  const sitemaps = [];
  let current = null;
  let inAgents = false;
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim();
    const m = line.match(/^([A-Za-z-]+)\s*:\s*(.*)$/);
    if (!m) continue;
    const field = m[1].toLowerCase();
    const value = m[2].trim();
    if (field === 'sitemap') { if (value) sitemaps.push(value); continue; }
    if (field === 'user-agent') {
      // Agent lines one after another share a group; an agent line after a rule starts a new one.
      if (!inAgents) { current = { agents: [], allow: [], disallow: [] }; groups.push(current); }
      current.agents.push(value.toLowerCase());
      inAgents = true;
      continue;
    }
    inAgents = false;
    if (!current) continue; // a rule before any agent line binds no one
    if (field === 'allow' && value) current.allow.push(value);
    else if (field === 'disallow' && value) current.disallow.push(value);
  }
  const me = agent.toLowerCase();
  const pick = (test) => groups.filter((g) => g.agents.some(test));
  let name = me;
  let mine = pick((a) => a !== '*' && a !== '' && me.includes(a));
  if (!mine.length) { name = '*'; mine = pick((a) => a === '*'); }
  return {
    group: mine.length ? name : null,
    allow: mine.flatMap((g) => g.allow),
    disallow: mine.flatMap((g) => g.disallow),
    sitemaps,
  };
}

/** A robots.txt path pattern (`*` any run, `$` end) as a RegExp anchored at the start of the path. */
function pattern(rule) {
  const end = rule.endsWith('$');
  const body = (end ? rule.slice(0, -1) : rule).split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*');
  return new RegExp(`^${body}${end ? '$' : ''}`);
}

/**
 * May `path` be fetched under these rules? The longest matching rule decides; a tie goes to Allow.
 *
 * @param {{ allow: string[], disallow: string[] }} rules
 * @param {string} path - path and query, e.g. "/jobs?page=2"
 */
export function robotsAllows(rules, path) {
  let best = { length: -1, allowed: true };
  for (const [list, allowed] of /** @type {Array<[string[], boolean]>} */ ([[rules.disallow, false], [rules.allow, true]])) {
    for (const rule of list) {
      if (!pattern(rule).test(path)) continue;
      if (rule.length > best.length || (rule.length === best.length && allowed)) best = { length: rule.length, allowed };
    }
  }
  return best.allowed;
}

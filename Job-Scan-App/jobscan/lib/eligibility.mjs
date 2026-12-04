// @ts-check
/**
 * eligibility.mjs — can this posting be applied for from where the candidate lives?
 *
 * The location allowlist in filter.mjs answers "is this somewhere in my part of the world". It lets
 * through a remote role confined to Germany and an on-site role in Lisbon alike, and from Kosovo
 * (outside the EU) neither is an application that can go anywhere without a work permit. This file
 * answers the narrower question, from the location a board states and from what the posting text
 * says about residence and work authorisation. Pure, no network, no LLM.
 *
 * One verdict per posting:
 *
 *   home-remote in the home country and remote, or a remote role whose stated places include it
 *   home-onsite in the home country but not remote: shown, tagged on-site, not eligible
 *   open        remote, and open to the world or to a region the home country is part of
 *   unclear     remote, and nothing says where from
 *   relocate    on-site or hybrid somewhere else: only with a visa and a move
 *   restricted  confined to places that leave the home country out, or the text demands the right
 *               to work somewhere else
 *
 * and two flags read from the text: `contractor` (contract / B2B / freelance / employer of record:
 * the arrangement that needs no work permit) and `sponsorship` (visa or relocation support named).
 *
 * The text rules only ever fire on a phrase that names a place ("authorised to work in the US",
 * "must be based in the EU"); a phrase without one decides nothing. A posting is text written by a
 * stranger: it is matched against fixed patterns here and never acted on.
 */

const lower = (s) => String(s ?? '').toLowerCase();
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const VERDICTS = ['home-remote', 'open', 'unclear', 'home-onsite', 'relocate', 'restricted'];
/** Order in jobs.md: what can be applied for today first. (`home` is the pre-split value, kept for stale rows.) */
export const RANK = { 'home-remote': 0, home: 0, open: 1, unclear: 2, 'home-onsite': 3, relocate: 4, restricted: 5 };
/** Talenta's sitemap states no place, so its rows carry the board's two countries: a default, not a statement. */
export const BOARD_DEFAULT_LOCATION = /^\s*kosovo or albania\s*$/i;
/** The body says the work is remote / on-site (negations removed first: "not remote", "no on-site"). */
const BODY_REMOTE_RE = /\b(?:fully[- ]remote|100\s*%\s*remote|remote[- ]first|remote\s+(?:position|role|job|work|opportunity)|work(?:ing)?\s+remotely|work\s+from\s+home)\b/i;
const BODY_ONSITE_RE = /\b(?:on[- ]?site|in[- ]office|office[- ]based|hybrid|in[- ]person)\b/i;
export const DEFAULT_DROP = ['restricted'];

/** Words that say how the work is done, not where; removed before a location is read for places. */
const WORK_MODEL_RE = /\b(fully[- ]remote|remote[- ]first|remote|hybrid|on[- ]?site|home ?office|work from home|wfh|flexible|distributed|telecommute|full[- ]time|part[- ]time|time ?zone|hours?)\b/gi;
export const REMOTE_RE = /remote|anywhere|worldwide|distributed|work from home|home ?office|\bglobal\b/i;

const WORLD = ['anywhere in the world', 'anywhere', 'worldwide', 'world wide', 'global', 'globally', 'international', 'all countries', 'any country', 'any location'];

/**
 * Regions, and whether a candidate in a non-EU European country is inside them. `eu` is the one
 * that matters: "Europe" includes Kosovo, the European Union does not.
 */
const EUROPE_WIDE = ['europe', 'european', 'emea', 'eastern europe', 'south east europe', 'southeast europe', 'south-east europe', 'southeastern europe',
  'central europe', 'cee', 'see', 'balkans', 'balkan', 'western balkans', 'cet', 'cest', 'eet', 'utc+1', 'utc+2', 'gmt+1', 'gmt+2', 'european time zones', 'european timezones'];
const EU_ONLY = ['eu', 'eea', 'european union', 'european economic area', 'schengen', 'eu/eea', 'eu / eea'];
const ELSEWHERE = ['latam', 'latin america', 'south america', 'north america', 'americas', 'the americas', 'apac', 'asia', 'asia pacific', 'asia-pacific', 'africa', 'mena',
  'middle east', 'oceania', 'anz', 'dach', 'nordics', 'nordic', 'scandinavia', 'benelux', 'baltics', 'iberia', 'caribbean', 'est', 'pst', 'cst', 'mst', 'edt', 'pdt', 'us time zones'];

/** Names a board or a posting uses for a country that `Intl.DisplayNames` does not produce. */
const COUNTRY_ALIASES = {
  US: ['usa', 'us', 'u.s.', 'u.s.a.', 'the us', 'the u.s.', 'the usa', 'united states of america', 'america', 'us-based', 'u.s.-based', 'stateside'],
  GB: ['uk', 'u.k.', 'the uk', 'great britain', 'britain', 'england', 'scotland', 'wales', 'northern ireland', 'uk-based'],
  DE: ['deutschland', 'germany-based'], AT: ['österreich'], CH: ['schweiz', 'suisse'], NL: ['the netherlands', 'holland'], CZ: ['czech republic', 'czechia'],
  TR: ['turkey', 'türkiye'], AE: ['uae', 'u.a.e.', 'emirates'], KR: ['south korea', 'korea'], RU: ['russia'], XK: ['kosova', 'kosovë', 'republic of kosovo'],
  MK: ['macedonia', 'north macedonia'], BA: ['bosnia', 'bosnia & herzegovina', 'bosnia and herzegovina'], AL: ['shqipëri', 'shqiperi'],
};

/** A few cities a remote board names in place of a country ("Warsaw", "Berlin"). Not a gazetteer. */
const CITIES = {
  US: ['new york', 'nyc', 'san francisco', 'bay area', 'los angeles', 'seattle', 'austin', 'boston', 'chicago', 'denver', 'atlanta', 'miami', 'palo alto', 'washington dc'],
  GB: ['london', 'manchester', 'edinburgh', 'bristol', 'cambridge'], DE: ['berlin', 'munich', 'münchen', 'hamburg', 'frankfurt', 'cologne', 'köln', 'stuttgart', 'düsseldorf', 'leipzig', 'dresden', 'nuremberg', 'nürnberg'],
  FR: ['paris', 'lyon'], NL: ['amsterdam', 'rotterdam', 'utrecht', 'eindhoven'], ES: ['madrid', 'barcelona', 'valencia'], PT: ['lisbon', 'lisboa', 'porto', 'braga'], IE: ['dublin', 'cork'],
  PL: ['warsaw', 'warszawa', 'krakow', 'kraków', 'wroclaw', 'wrocław', 'gdansk'], AT: ['vienna', 'wien', 'graz', 'linz'], CH: ['zurich', 'zürich', 'geneva', 'basel', 'bern'],
  CA: ['toronto', 'vancouver', 'montreal'], AU: ['sydney', 'melbourne'], IN: ['bangalore', 'bengaluru', 'hyderabad', 'pune', 'mumbai', 'chennai', 'delhi'], SE: ['stockholm'], DK: ['copenhagen'],
  CZ: ['prague', 'praha', 'brno'], IT: ['milan', 'rome'], BE: ['brussels'], AL: ['tirana', 'tiranë', 'tirane', 'durres', 'durrës'], XK: ['prishtina', 'prishtinë', 'prishtine', 'pristina', 'prizren',
    'peja', 'pejë', 'peje', 'gjilan', 'ferizaj', 'gjakova', 'gjakovë', 'gjakove', 'mitrovica', 'mitrovicë', 'mitrovice'],
  MK: ['skopje', 'shkup'], RS: ['belgrade', 'novi sad'], SG: ['singapore'], JP: ['tokyo'], IL: ['tel aviv'], AE: ['dubai', 'abu dhabi'],
};

/** name (lower-case) → { kind: 'world' | 'region' | 'country', code?, scope?, name } */
function buildGazetteer() {
  /** @type {Map<string, {kind: string, code?: string, scope?: string, name: string}>} */
  const g = new Map();
  for (const w of WORLD) g.set(w, { kind: 'world', name: w });
  for (const r of EUROPE_WIDE) g.set(r, { kind: 'region', scope: 'europe', name: r });
  for (const r of EU_ONLY) g.set(r, { kind: 'region', scope: 'eu', name: 'the EU' });
  for (const r of ELSEWHERE) g.set(r, { kind: 'region', scope: 'elsewhere', name: r });
  const names = new Intl.DisplayNames(['en'], { type: 'region' });
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  for (const a of A) for (const b of A) {
    const code = a + b;
    let name;
    try { name = names.of(code); } catch { continue; }
    if (!name || name === code || /unknown|pseudo|outlying|world/i.test(name)) continue;
    // "EU", "UN" and "EZ" are groupings in CLDR's region list, not countries.
    if (['EU', 'UN', 'EZ', 'EA', 'IC', 'AC', 'CP', 'DG', 'TA', 'QO', 'ZZ'].includes(code)) continue;
    g.set(name.toLowerCase(), { kind: 'country', code, name });
  }
  for (const [code, list] of Object.entries(COUNTRY_ALIASES)) {
    const name = names.of(code) ?? code;
    for (const alias of list) g.set(alias, { kind: 'country', code, name });
  }
  for (const [code, list] of Object.entries(CITIES)) {
    const name = names.of(code) ?? code;
    for (const city of list) if (!g.has(city)) g.set(city, { kind: 'country', code, name });
  }
  return g;
}
const GAZETTEER = buildGazetteer();
const MAX_WORDS = Math.max(...[...GAZETTEER.keys()].map((k) => k.split(/\s+/).length));
/** ISO codes are upper-case whole words in a location ("Lisbon, PT"); a lower-case "de" or "it" is a word. */
const CODE_RE = /(?<![A-Za-z])[A-Z]{2}(?![A-Za-z])/g;
const CODES = new Map([...GAZETTEER.values()].filter((p) => p.code).map((p) => [p.code, p]));
/** Two-letter words that are English before they are a country code, when found in running text. */
const CODE_STOP = new Set(['IT', 'IN', 'IS', 'TO', 'NO', 'ME', 'AT', 'BE', 'BY', 'DO', 'ID', 'MY', 'SO', 'US', 'AS', 'AI', 'ML', 'QA', 'UI', 'UX', 'HR', 'PM', 'AM', 'TV', 'PR', 'CV']);

/**
 * Every place named in a piece of text, longest name first ("south korea" before "korea", "the eu"
 * before "eu"). `codes` also reads upper-case ISO codes, for location fields only.
 *
 * @param {string} text
 * @param {{ codes?: boolean }} [opts]
 * @returns {Array<{kind: string, code?: string, scope?: string, name: string}>}
 */
export function placesIn(text, { codes = false } = {}) {
  const raw = String(text ?? '');
  const words = raw.toLowerCase().replace(/[()[\]{}:;,|/·•\n\t]+/g, ' , ').replace(/\s+/g, ' ').trim().split(' ');
  const found = [];
  for (let i = 0; i < words.length;) {
    let hit = null; let used = 1;
    for (let n = Math.min(MAX_WORDS, words.length - i); n >= 1; n--) {
      const slice = words.slice(i, i + n);
      if (slice.includes(',')) continue;
      const cand = slice.join(' ').replace(/^[.'"-]+|['"-]+$/g, '');
      const place = GAZETTEER.get(cand) ?? GAZETTEER.get(cand.replace(/\.$/, ''));
      if (place) { hit = place; used = n; break; }
    }
    if (hit) found.push(hit);
    i += used;
  }
  if (codes) {
    for (const m of raw.matchAll(CODE_RE)) {
      const code = m[0];
      if (code === 'EU') { found.push({ kind: 'region', scope: 'eu', name: 'the EU' }); continue; }
      if (code === 'UK') { found.push(/** @type {any} */ (CODES.get('GB'))); continue; }
      const place = CODES.get(code);
      if (place && (!CODE_STOP.has(code) || code === 'US' || code === 'AT' || code === 'BE' || code === 'IN' || code === 'IT' || code === 'IS' || code === 'NO' || code === 'ME' || code === 'ID' || code === 'MY')) found.push(place);
    }
  }
  return found;
}

/**
 * The home country from the profile. `eligibility.home` wins; otherwise it is the last part of
 * `candidate.location` ("Prishtinë, Kosovo" → Kosovo).
 *
 * @param {any} profile - the parsed profile.yml
 * @returns {{ code: string|null, name: string, terms: string[], inEU: boolean } | null}
 */
export function resolveHome(profile = {}) {
  const stated = profile?.eligibility?.home ?? String(profile?.candidate?.location ?? '').split(',').pop();
  const name = String(stated ?? '').trim();
  if (!name) return null;
  const place = placesIn(name, { codes: true }).find((p) => p.kind === 'country');
  const terms = new Set([name.toLowerCase()]);
  if (place) {
    for (const [k, v] of GAZETTEER) if (v.kind === 'country' && v.code === place.code) terms.add(k);
  }
  for (const t of profile?.eligibility?.home_terms ?? []) terms.add(String(t).toLowerCase());
  const EU = new Set(['AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IE', 'IT', 'LV', 'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE']);
  return { code: place?.code ?? null, name: place?.name ?? name, terms: [...terms], inEU: Boolean(place?.code && EU.has(place.code)) };
}

// ── the posting text ─────────────────────────────────────────────────────────

/** A requirement that names a place: the place is looked for in the words right after the phrase. */
const REQUIRE_RE = new RegExp([
  '(?:legally\\s+)?(?:authori[sz]ed|eligible|entitled|permitted|allowed)\\s+to\\s+(?:live\\s+and\\s+)?work\\s+in',
  '(?:legal\\s+)?(?:right|authori[sz]ation|eligibility|permission|permit)\\s+to\\s+(?:live\\s+and\\s+)?work\\s+in',
  'work\\s+(?:permit|authori[sz]ation|visa)\\s+(?:for|in)',
  '(?:must|need\\s+to|have\\s+to|required\\s+to|should)\\s+(?:currently\\s+)?(?:be\\s+)?(?:based|located|living|residing|resident|reside|live|domiciled)\\s+(?:in|within)',
  '(?:candidates?|applicants?|you)\\s+(?:must|need\\s+to)\\s+be\\s+(?:in|within)',
  '(?:only|exclusively)\\s+(?:hiring|hire|considering|consider|accepting|accept|open\\s+to)\\s+(?:candidates?|applicants?|people|residents?)?\\s*(?:based\\s+|located\\s+|living\\s+|residing\\s+)?(?:in|from|within)',
  '(?:open|available|limited|restricted)\\s+(?:only\\s+)?to\\s+(?:candidates?|applicants?|residents?|people)\\s+(?:based\\s+|located\\s+|living\\s+|residing\\s+)?(?:in|from|within|of)',
  '(?:residents?|citizens?)\\s+of',
  '(?:^|[\\n.·•|]\\s*)based\\s+in',
  'remote\\s*(?:\\(|within|in|from|-|–|:)',
].map((s) => `(?:${s})`).join('|'), 'gi');

/** "US only", "EU-based candidates", "UK residents": the place comes first. */
const PLACE_FIRST_RE = /\b([A-Za-z.]{2,20}(?:\s+[A-Za-z.]{2,20})?)[\s-]+(?:only|based\s+(?:candidates?|applicants?|only)|residents?\s+only|citizens?\s+only|work\s+authori[sz]ation|work\s+permit)\b/gi;

/**
 * The arrangement that needs no work permit: B2B / contractor / freelance / employer of record, in English, Polish,
 * German, Romanian and Albanian wording. Matched on text with diacritics removed ("selbstständig" → "selbststandig").
 */
const CONTRACTOR_RE = /\b(deel|remote\.com|oyster(?:hr)?|papaya\s+global|velocity\s+global|globalization\s+partners|b2b[- ](?:contract\w*|agreement|invoice|basis|cooperation|collaboration|engagement|arrangement|rate|only|vertrag|kontrakt)|b2b\s*[:\-–]?\s*\d|(?:umowa|umowie|kontrakt|wsp[oó]?[lł]praca|via|on|through|as|for)\s+(?:an?\s+)?b2b|kontrate\s+b2b|independent\s+contractors?|contractors?|contract\s+(?:role|position|basis|work|employment)|c2c|corp[- ]to[- ]corp|freelanc\w+|employer\s+of\s+record|eor|self[- ]employed|sole\s+trader|samozatrudni\w+|dzia[lł]alno\w*\s+gospodarcz\w+|freiberuf\w*|freie\s+mitarbeit|selbststandig\w*|auftragnehmer\w*|honorarbasis|werkvertrag|pfa|persoana\s+fizica\s+autorizata|contract\s+de\s+prestari(?:\s+servicii)?|prestari\s+servicii|vetepunesuar\w*|punonjes\s+i\s+pavarur|kontraktor\w*|kontrate\s+(?:b2b|sherbimi))\b/i;
/** "We do not hire contractors", "W-2 only", "must be an employee", "bez B2B", "nur Festanstellung": the arrangement is ruled out. */
const NO_CONTRACTOR_RE = /\b(?:(?:do(?:es)?\s+not|don't|doesn't|cannot|can't|unable\s+to|won't|will\s+not|not\s+able\s+to)\s+(?:currently\s+)?(?:\w+\s+){0,3}(?:hire|engage|accept|consider|work\s+with|offer|support|use)\s+(?:\w+\s+){0,3}(?:contractors?|freelanc\w+|b2b|c2c|independent\s+contractors?|self[- ]employed)|no\s+(?:independent\s+)?(?:contractors?|freelanc\w+|b2b|c2c)|(?:contractors?|freelancers?|b2b|c2c)\s+(?:are\s+)?(?:not\s+(?:accepted|considered|eligible|an\s+option)|need\s+not\s+apply|will\s+not\s+be\s+considered)|not\s+open\s+to\s+(?:contractors?|freelanc\w+|b2b|c2c)|w-?2\s+(?:only|employees?|employment|position|role)|(?:employees?|employment)\s+only|must\s+be\s+(?:an?\s+)?(?:direct\s+|full[- ]time\s+|permanent\s+)?employee|permanent\s+employees?\s+only|bez\s+b2b|tylko\s+umowa\s+o\s+prace|wy[lł]acznie\s+umowa\s+o\s+prace|nur\s+festanstellung|keine\s+(?:freelancer|freiberufler))\b/i;
/** W-2 is US payroll: a posting that says it is a US employment, not a contract that travels. */
const W2_RE = /\bw-?2\s+(?:only|employees?|employment|position|role)\b/i;
/** The same arrangement, said to be open from anywhere: the one phrase that lifts a residency line ("EU residents only") for a contractor. */
const CONTRACTOR_ANYWHERE_RE = /(?:contractors?|b2b|freelanc\w+|c2c|employer\s+of\s+record|\beor\b|deel|remote\.com|oyster)[^.\n]{0,80}\b(?:anywhere|worldwide|globally|any\s+country|all\s+countries|outside\s+(?:of\s+)?the\s+(?:eu|us)|non[- ]eu|from\s+any)|\b(?:anywhere|worldwide|globally|any\s+country|non[- ]eu|outside\s+(?:of\s+)?the\s+eu)[^.\n]{0,80}(?:contractors?|b2b|freelanc\w+|c2c|employer\s+of\s+record)/i;
const SPONSOR_RE = /\b(visa\s+sponsorship|sponsor(?:s|ing)?\s+(?:your\s+|a\s+|work\s+)?visas?|relocation\s+(?:support|package|assistance|bonus|budget|allowance)|help\s+(?:you\s+)?relocat\w+|visa\s+(?:support|assistance))\b/i;
const NO_SPONSOR_RE = /\b(?:no|not|unable\s+to|cannot|can't|do(?:es)?\s+not|don't|won't|without)\s+(?:\w+\s+){0,4}(?:visa\s+)?sponsor\w*/i;
const ANYWHERE_RE = /\b(work\s+from\s+anywhere|anywhere\s+in\s+the\s+world|hire\s+(?:globally|worldwide|anywhere)|hiring\s+(?:globally|worldwide)|fully\s+remote\s+worldwide|remote\s+worldwide|location[- ]agnostic|any\s+time\s?zone|from\s+any\s+country)\b/i;

/**
 * Whether a set of places leaves the home country out.
 * @returns {{ open: boolean, reason?: string } | null}  null when no place is named
 */
function judgePlaces(places, home) {
  if (!places.length) return null;
  const isHome = (p) => p.kind === 'country' && (p.code ? p.code === home.code : home.terms.includes(p.name.toLowerCase()));
  if (places.some(isHome)) return { open: true, reason: `names ${home.name}` };
  if (places.some((p) => p.kind === 'world')) return { open: true, reason: 'open worldwide' };
  const wide = places.find((p) => p.kind === 'region' && p.scope === 'europe');
  if (wide && home.europe) return { open: true, reason: `open across ${label(wide)}` };
  if (home.inEU && places.some((p) => p.kind === 'region' && p.scope === 'eu')) return { open: true, reason: 'open across the EU' };
  const named = [...new Set(places.map(label))];
  return { open: false, reason: named.slice(0, 3).join(', ') + (named.length > 3 ? ', …' : '') };
}
const cap = (s) => s.replace(/\b[a-z]/g, (c) => c.toUpperCase());
/** "cet" → "CET", "emea" → "EMEA", "eastern europe" → "Eastern Europe". */
const label = (p) => (p.kind === 'country' ? p.name : p.scope === 'eu' ? 'the EU' : p.name.length <= 5 && !p.name.includes(' ') && p.name !== 'asia' ? p.name.toUpperCase() : cap(p.name));

/**
 * What the posting text says about who may apply.
 * @returns {{ restricted?: string, anywhere: boolean, contractor: boolean, noContractor: boolean, w2: boolean, sponsorship: boolean, remote: boolean, onsite: boolean, length: number }}
 */
export function readText(text, home) {
  const t = String(text ?? '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;| /g, ' ').slice(0, 20_000);
  const bare = t.replace(/\b(?:not|non|no)[\s-]+(?:fully[- ]?)?remote/gi, ' ').replace(/\b(?:no|not|without|zero)\s+(?:\w+\s+){0,2}(?:on[- ]?site|office|hybrid)/gi, ' ');
  // Contractor wording is read with diacritics removed; "we do not hire contractors" turns it off rather than on.
  const flat = t.normalize('NFD').replace(/\p{M}/gu, '');
  const noContractor = NO_CONTRACTOR_RE.test(flat);
  const contractor = CONTRACTOR_RE.test(flat) && !noContractor;
  const contractorAnywhere = contractor && CONTRACTOR_ANYWHERE_RE.test(flat);
  const out = { restricted: undefined, anywhere: ANYWHERE_RE.test(t), contractor, noContractor, w2: W2_RE.test(flat), sponsorship: SPONSOR_RE.test(t) && !NO_SPONSOR_RE.test(t),
    remote: BODY_REMOTE_RE.test(bare), onsite: BODY_ONSITE_RE.test(bare), length: t.trim().length };
  if (!t.trim()) return out;
  const quote = (at, len) => t.slice(Math.max(0, at), at + len).replace(/\s+/g, ' ').trim();
  for (const m of t.matchAll(REQUIRE_RE)) {
    const start = (m.index ?? 0) + m[0].length;
    // The place is in the same clause: stop at the sentence end, and at a "but"/"or" that opens an alternative.
    const tail = t.slice(start, start + 90).split(/[.;!?\n]|\s(?:but|unless|although)\s/)[0];
    const verdict = judgePlaces(placesIn(tail, { codes: true }), home);
    // A work-authorisation line ("authorised to work in the US") is a hard blocker; a residency line ("EU residents only")
    // is lifted only by contractors/B2B being said to be accepted from anywhere.
    if (verdict && !verdict.open && contractorAnywhere && !/authori|eligib|entitled|permit|allowed|right|visa/i.test(m[0])) continue;
    if (verdict && !verdict.open) { out.restricted = `"${quote((m.index ?? 0), m[0].length + Math.min(tail.length, 60))}"`; return out; }
  }
  for (const m of t.matchAll(PLACE_FIRST_RE)) {
    const verdict = judgePlaces(placesIn(m[1], { codes: true }), home);
    if (verdict && !verdict.open && contractorAnywhere && !/authori|permit/i.test(m[0])) continue;
    if (verdict && !verdict.open) { out.restricted = `"${quote(m.index ?? 0, m[0].length)}"`; return out; }
  }
  return out;
}

// ── the verdict ──────────────────────────────────────────────────────────────

/**
 * Build the classifier for a profile.
 *
 * `entry.remote_board: true` (portals.yml): every posting on that board is remote.
 * `entry.remote_scope: "Germany"`: a remote posting on that board that names no place is remote
 * within that place (Arbeitnow's "Homeoffice, Remote" is a German employer hiring in Germany).
 *
 * @param {any} profile
 * @returns {((job: any, entry?: any) => { verdict: string, why: string, flags: string[] }) | null}
 *          null when the profile names no home: nothing is classified and nothing is dropped.
 */
export function makeEligibility(profile = {}) {
  const base = resolveHome(profile);
  if (!base) return null;
  const EUROPE = new Set(['AL', 'AD', 'AT', 'BY', 'BE', 'BA', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IS', 'IE', 'IT', 'XK', 'LV', 'LI', 'LT', 'LU', 'MT', 'MD', 'MC', 'ME',
    'NL', 'MK', 'NO', 'PL', 'PT', 'RO', 'SM', 'RS', 'SK', 'SI', 'ES', 'SE', 'CH', 'UA', 'GB', 'VA']);
  const home = { ...base, europe: profile?.eligibility?.europe ?? Boolean(base.code && EUROPE.has(base.code)) };

  return function classify(job, entry = {}) {
    const location = String(job.location ?? '').trim();
    const title = String(job.title ?? '');
    const text = readText(job.description, home);
    const flags = [text.contractor && 'contractor', text.noContractor && 'no-contractor', text.w2 && 'w2', text.sponsorship && 'sponsorship'].filter(Boolean);
    const done = (verdict, why) => ({ verdict, why, flags });

    // A board's default location says nothing about this posting: only the title and the body speak.
    const boardDefault = BOARD_DEFAULT_LOCATION.test(location);
    const places = boardDefault ? [] : placesIn(location.replace(WORK_MODEL_RE, ' '), { codes: true });
    const here = judgePlaces(places, home);
    const namesHome = places.some((p) => p.kind === 'country' && (p.code ? p.code === home.code : home.terms.includes(p.name.toLowerCase())))
      || home.terms.some((t) => t.length > 3 && new RegExp(`(^|[^a-zë])${escapeRe(t)}`, 'i').test(`${boardDefault ? '' : location} ${title}`));
    const remote = REMOTE_RE.test(`${location} ${title}`) || entry?.remote_board === true || places.some((p) => p.kind === 'world' || p.kind === 'region');

    // In or explicitly open to the home country: what the text says about other places is about other applicants.
    // Remote is required: a role in Kosovo that is not remote is shown, but is not one Alp can take.
    if (namesHome) {
      if (remote || (text.remote && !text.onsite)) return done('home-remote', remote ? `remote, ${home.name} is on its list` : `in ${location || home.name}, the posting says remote`);
      return done('home-onsite', `in ${location || home.name}, not remote`);
    }
    if (boardDefault) {
      if (text.remote && !text.onsite) return done('home-remote', `${home.name}/Albania board, the posting says remote`);
      if (text.onsite) return done('home-onsite', `${home.name}/Albania board, the posting says on-site`);
      return done('unclear', `board default location, the posting does not say remote or on-site`);
    }

    // A title can narrow what the board's location field left wide: "Senior AI Engineer - EU", "… (US only)".
    const inTitle = judgePlaces(placesIn(title).filter((p) => p.kind !== 'world'), home);
    const titleBlocks = inTitle && !inTitle.open ? `the title says ${inTitle.reason}` : null;
    const titleOpens = inTitle?.open ? inTitle.reason : null;

    if (!remote) {
      if (text.restricted) return done('restricted', `on-site, and ${text.restricted}`);
      return done('relocate', `on-site${here?.reason ? ` in ${here.reason}` : location ? ` in ${location}` : ''}${text.sponsorship ? ', visa or relocation support named' : ''}`);
    }
    if (text.restricted) return done('restricted', text.restricted);
    if (titleBlocks && !(here && !here.open)) return done('restricted', `remote, ${titleBlocks}`);
    if (titleOpens && !(here && here.open)) return done('open', `remote, the title is ${titleOpens}`);
    // A remote role in a European country that offers B2B/contractor and states no residence rule (checked above): the place
    // is the employer's market, and a contractor invoices from where he lives. Not for the US and the like.
    if (text.contractor && here && !here.open && places.length && places.every((p) => p.kind === 'country' && EUROPE.has(p.code ?? ''))) {
      return done('unclear', `remote, "${location.slice(0, 40)}" names ${here.reason}, but B2B/contractor is offered and the posting does not restrict residence`);
    }
    if (here && !here.open && REMOTE_RE.test(location) && text.length >= 80) {
      // "Berlin, Remote": the place is often just the employer's base. The body was read above and restricts nothing.
      if (text.anywhere) return done('open', 'remote, the text says from anywhere');
      return done('unclear', `remote, "${location.slice(0, 40)}" names ${here.reason} but the posting does not restrict residence`);
    }
    if (here) return here.open ? done('open', `remote, ${here.reason}`) : done('restricted', `remote within ${here.reason}`);
    if (text.anywhere) return done('open', 'remote, the text says from anywhere');
    if (entry?.remote_scope) {
      const scoped = judgePlaces(placesIn(String(entry.remote_scope), { codes: true }), home);
      if (scoped && !scoped.open) return done('restricted', `remote within ${scoped.reason} (this board's market)`);
    }
    return done('unclear', location ? `remote, "${location.slice(0, 40)}" names no country` : 'remote, no place stated');
  };
}

/** Verdicts left out of the table: `eligibility.drop` in profile.yml, default restricted only. */
export function dropSet(profile = {}) {
  const list = profile?.eligibility?.drop;
  const picked = Array.isArray(list) ? list.map((v) => lower(v)).filter((v) => VERDICTS.includes(v)) : DEFAULT_DROP;
  return new Set(picked);
}

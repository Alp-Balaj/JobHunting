#!/usr/bin/env node
// @ts-check
/**
 * smoke-test.mjs — offline verification of the whole pipeline.
 *
 * Runs every stage (load → route → fetch → normalize → filter → dedup → render)
 * against fixture payloads instead of the live network, so it passes on a
 * plane, in CI, or behind a corporate proxy. If this is green, the only thing
 * left that can break is a board changing its response shape.
 *
 *   node smoke-test.mjs
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { loadProviders, resolveProvider } from './providers/_registry.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
let pass = 0;
const fail = [];

const test = async (name, fn) => {
  try {
    await fn();
    pass++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    fail.push({ name, err });
    console.log(`  ✖ ${name}\n      ${err.message}`);
  }
};

/** A ctx that serves canned payloads by URL substring instead of hitting the network. */
const stubCtx = (routes) => ({
  transport: 'http',
  async fetchJson(url) {
    const hit = Object.entries(routes).find(([frag]) => url.includes(frag));
    if (!hit) throw new Error(`stub: no route for ${url}`);
    return hit[1];
  },
  async fetchText(url) {
    const hit = Object.entries(routes).find(([frag]) => url.includes(frag));
    if (!hit) throw new Error(`stub: no route for ${url}`);
    return typeof hit[1] === 'string' ? hit[1] : JSON.stringify(hit[1]);
  },
  async fetchResponse() { throw new Error('stub: fetchResponse unused'); },
  sleep: async () => {},
});

console.log('\n▸ registry');
const providers = await loadProviders(path.join(ROOT, 'providers'));

await test('every provider file loads and satisfies { id, fetch }', () => {
  assert.ok(providers.size >= 19, `expected >=19 providers, got ${providers.size}`);
  for (const [id, p] of providers) {
    assert.equal(typeof p.fetch, 'function', `${id}.fetch is not a function`);
    assert.equal(typeof p.id, 'string');
  }
});

await test('underscore helpers are NOT loaded as providers', () => {
  for (const id of providers.keys()) assert.ok(!id.startsWith('_'), `${id} leaked in`);
  assert.ok(!providers.has('_http'), '_http.mjs was loaded as a provider');
});

console.log('\n▸ routing');

await test('explicit provider: field wins', () => {
  const r = resolveProvider({ name: 'x', provider: 'remoteok' }, providers);
  assert.ok(r && 'provider' in r && r.provider.id === 'remoteok');
});

await test('unknown provider id reports an error, does not throw', () => {
  const r = resolveProvider({ name: 'x', provider: 'nope' }, providers);
  assert.ok(r && 'error' in r && /unknown provider/.test(r.error));
});

await test('greenhouse careers_url auto-detects with no provider: field', () => {
  const r = resolveProvider({ name: 'Acme', careers_url: 'https://job-boards.greenhouse.io/acme' }, providers);
  assert.ok(r && 'provider' in r, 'nothing claimed the greenhouse URL');
  assert.equal(r.provider.id, 'greenhouse');
});

await test('lever careers_url auto-detects', () => {
  const r = resolveProvider({ name: 'Acme', careers_url: 'https://jobs.lever.co/acme' }, providers);
  assert.ok(r && 'provider' in r && r.provider.id === 'lever');
});

await test('an unroutable URL returns null rather than guessing', () => {
  const r = resolveProvider({ name: 'x', careers_url: 'https://example.com/jobs' }, providers);
  assert.equal(r, null);
});

console.log('\n▸ fetch + normalize (fixtures)');

await test('remoteok: skips the metadata row, normalizes the rest', async () => {
  const ctx = stubCtx({
    'remoteok.com/api': [
      { last_updated: '2026-09-01', legal: '…' },
      { position: 'Backend Engineer', company: 'Acme', location: 'Europe', url: 'https://remoteok.com/l/1' },
      { position: '   ', company: 'Bad', url: 'https://remoteok.com/l/2' }, // dropped: blank title
      { position: 'Dev', company: 'Bad2', url: 'javascript:alert(1)' },      // dropped: non-http url
    ],
  });
  const jobs = await providers.get('remoteok').fetch({ name: 'RemoteOK' }, ctx);
  assert.equal(jobs.length, 1, `expected 1 usable job, got ${jobs.length}`);
  assert.equal(jobs[0].title, 'Backend Engineer');
  assert.equal(jobs[0].company, 'Acme');
});

await test('greenhouse: pulls jobs[] and keeps absolute_url', async () => {
  const ctx = stubCtx({
    'boards-api.greenhouse.io': {
      jobs: [
        { title: 'Platform Engineer', absolute_url: 'https://job-boards.greenhouse.io/acme/jobs/1', location: { name: 'Remote - EU' }, updated_at: '2026-09-01T00:00:00Z' },
        { title: 'No URL', location: { name: 'Berlin' } }, // dropped
      ],
    },
  });
  const jobs = await providers.get('greenhouse').fetch({ name: 'Acme', api: 'https://boards-api.greenhouse.io/v1/boards/acme/jobs' }, ctx);
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].title, 'Platform Engineer');
});

await test('greenhouse: refuses a hostname outside the allowlist (SSRF guard)', async () => {
  await assert.rejects(
    () => providers.get('greenhouse').fetch({ name: 'Evil', api: 'https://evil.example.com/v1/boards/x/jobs' }, stubCtx({})),
    /untrusted hostname/,
  );
});

await test('greenhouse: refuses plain HTTP', async () => {
  await assert.rejects(
    () => providers.get('greenhouse').fetch({ name: 'Evil', api: 'http://boards-api.greenhouse.io/v1/boards/x/jobs' }, stubCtx({})),
    /must use HTTPS/,
  );
});

await test('rippling: claims a board URL (locale prefix or not), nothing else', () => {
  const claim = (careers_url) => resolveProvider({ name: 'Acme', careers_url }, providers);
  for (const url of ['https://ats.rippling.com/acme-careers/jobs', 'https://ats.rippling.com/en-GB/acme-careers/jobs']) {
    const r = claim(url);
    assert.ok(r && 'provider' in r && r.provider.id === 'rippling', `${url} was not claimed`);
    assert.equal(r.provider.detect({ careers_url: url }).url, 'https://api.rippling.com/platform/api/ats/v1/board/acme-careers/jobs');
  }
  const rippling = providers.get('rippling');
  for (const bad of ['http://ats.rippling.com/acme/jobs', 'https://ats.rippling.com.evil.example/acme/jobs', 'https://ats.rippling.com/', 'not a url', null, 42]) {
    assert.equal(rippling.detect({ careers_url: bad }), null, `claimed ${bad}`);
  }
});

await test('rippling: one job per posting, its places joined; rows without a link dropped; no redirects followed', async () => {
  const calls = [];
  const ctx = { ...stubCtx({}), async fetchJson(url, opts) { calls.push({ url, opts }); return [
    { uuid: 'a', name: 'Backend Engineer', url: 'https://ats.rippling.com/acme-careers/jobs/a', workLocation: { label: 'Prishtina, Kosovo' } },
    { uuid: 'b', name: 'Account Executive', url: 'https://ats.rippling.com/acme-careers/jobs/b', workLocation: { label: 'Remote (Mexico)' } },
    { uuid: 'b', name: 'Account Executive', url: 'https://ats.rippling.com/acme-careers/jobs/b', workLocation: { label: 'Remote (Colombia)' } },
    { uuid: 'c', name: 'No link' },
    { uuid: 'd', name: 'Elsewhere', url: 'https://evil.example.com/jobs/d' },
    null,
  ]; } };
  const jobs = await providers.get('rippling').fetch({ name: 'Acme', careers_url: 'https://ats.rippling.com/acme-careers/jobs' }, ctx);
  assert.deepEqual(jobs, [
    { title: 'Backend Engineer', url: 'https://ats.rippling.com/acme-careers/jobs/a', company: 'Acme', location: 'Prishtina, Kosovo' },
    { title: 'Account Executive', url: 'https://ats.rippling.com/acme-careers/jobs/b', company: 'Acme', location: 'Remote (Mexico); Remote (Colombia)' },
  ]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.rippling.com/platform/api/ats/v1/board/acme-careers/jobs');
  assert.equal(calls[0].opts.redirect, 'error');
});

await test('rippling: an empty board is [], a body that is not a list says what it got, a bad URL never reaches the network', async () => {
  const rippling = providers.get('rippling'); const entry = { name: 'Acme', careers_url: 'https://ats.rippling.com/acme-careers/jobs' };
  assert.deepEqual(await rippling.fetch(entry, stubCtx({ 'api.rippling.com': [] })), []);
  await assert.rejects(() => rippling.fetch(entry, stubCtx({ 'api.rippling.com': { error_code: 'X', message: 'nope' } })), /unexpected response shape \(keys: error_code,message\)/);
  await assert.rejects(() => rippling.fetch({ name: 'Evil', careers_url: 'https://evil.example.com/acme/jobs' }, stubCtx({})), /cannot derive the board/);
});

const TELEGRAFI_FEED = `<?xml version="1.0" encoding="UTF-8" ?><rss version="2.0"><channel><title>Telegrafi Jobs - Job Board</title>
  <item><title><![CDATA[Backend Developer (C# & .NET) at Acme sh.p.k]]></title>
    <link>https://jobs.telegrafi.com/companies/acme/jobs/backend-developer-1</link><pubDate>Thu, 05 Nov 2026 02:00:00 GMT</pubDate>
    <description><![CDATA[<h2>Backend Developer</h2><p><strong>Company:</strong> Acme sh.p.k</p><p><strong>Location:</strong> Prizren</p><p><strong>Type:</strong> full-time</p><p><strong>Salary:</strong> Salary not specified</p><br/>
      <p>We build <strong>APIs</strong> in C#&nbsp;&amp; PostgreSQL.</p><p><a href="https://jobs.telegrafi.com/companies/acme/jobs/backend-developer-1">Apply for this position</a></p>]]></description></item>
  <item><title>QA Engineer at ExampleCo &amp; Sons</title>
    <link>https://jobs.telegrafi.com/companies/exampleco/jobs/qa-2</link><pubDate>not a date</pubDate>
    <description><![CDATA[<h2>QA Engineer</h2><p><strong>Company:</strong> ExampleCo &amp; Sons</p><p><strong>Location:</strong> null</p><br/><img src="https://cdn.example.com/poster.png"><br/><p><a href="https://jobs.telegrafi.com/companies/exampleco/jobs/qa-2">Apply for this position</a></p>]]></description></item>
  <item><title><![CDATA[Support Engineer at BigCo]]></title>
    <link>https://jobs.telegrafi.com/companies/bigco/jobs/support-3</link>
    <description><![CDATA[<p><strong>Company:</strong> BigCo</p><p><strong>Location:</strong> Remote</p><br/><p>Work from anywhere.</p>]]></description></item>
  <item><title><![CDATA[Elsewhere at Evil]]></title><link>https://evil.example.com/jobs/4</link></item>
  <item><title><![CDATA[]]></title><link>https://jobs.telegrafi.com/companies/acme/jobs/untitled-5</link></item>
</channel></rss>`;

await test('telegrafi: only an explicit provider: entry routes to it; the feed is read without following redirects', async () => {
  const telegrafi = providers.get('telegrafi');
  assert.deepEqual(telegrafi.detect({ name: 'Telegrafi Jobs', provider: 'telegrafi' }), { url: 'https://jobs.telegrafi.com/feed' });
  assert.equal(telegrafi.detect({ name: 'x', careers_url: 'https://jobs.telegrafi.com/' }), null);
  const calls = [];
  const jobs = await telegrafi.fetch({ name: 'Telegrafi Jobs', provider: 'telegrafi' }, { ...stubCtx({}), async fetchText(url, opts) { calls.push({ url, opts }); return TELEGRAFI_FEED; } });
  assert.equal(jobs.length, 3, 'a link off the board and an item with no title are dropped');
  assert.deepEqual(calls.map((c) => [c.url, c.opts.redirect]), [['https://jobs.telegrafi.com/feed', 'error']]);
  assert.deepEqual(await telegrafi.fetch({ name: 'x' }, stubCtx({ 'jobs.telegrafi.com': '<rss><channel></channel></rss>' })), []);
});

await test('telegrafi: role and employer split, the town gets its country, the body is the description', async () => {
  const { parseTelegrafiFeed } = await import('./providers/telegrafi.mjs');
  const [dev, qa, support] = parseTelegrafiFeed(TELEGRAFI_FEED);
  assert.equal(dev.title, 'Backend Developer (C# & .NET)');
  assert.equal(dev.company, 'Acme sh.p.k');
  assert.equal(dev.location, 'Prizren, Kosovo');
  assert.equal(dev.url, 'https://jobs.telegrafi.com/companies/acme/jobs/backend-developer-1');
  assert.equal(dev.postedAt, Date.parse('2026-11-05T02:00:00Z'));
  assert.equal(dev.description, 'We build APIs in C# & PostgreSQL.', 'the header and the apply link are not part of the body');
  assert.equal(qa.title, 'QA Engineer', 'an entity-encoded title is decoded before the employer is split off');
  assert.equal(qa.company, 'ExampleCo & Sons');
  assert.equal(qa.location, 'Kosovo', 'the board writes "null" when the employer gave no town');
  assert.ok(!('description' in qa) && !('postedAt' in qa), 'a poster image is not a body; a bad date is no date');
  assert.equal(support.location, 'Remote');
  assert.deepEqual(parseTelegrafiFeed(null), []);
});

const TALENTA_SITEMAP = `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
<url><loc>https://www.talenta.jobs/</loc></url>
<url><loc>https://www.talenta.jobs/punet/prishtine</loc></url>
<url><loc>https://www.talenta.jobs/companies/acme-labs</loc><lastmod>2026-10-30T03:20:19.458Z</lastmod></url>
<url><loc>https://www.talenta.jobs/companies/acme-labs/senior-backend-engineer-XHNL8o9M</loc><lastmod>2026-10-30T03:20:19.458Z</lastmod></url>
<url><loc>https://www.talenta.jobs/companies/exampleco/qa-engineer-prishtine-a-b_c-1Z</loc></url>
<url><loc>https://www.talenta.jobs/companies/bigco/shitese-prizren-gjakove-zv_0hCsP</loc></url>
<url><loc>https://www.talenta.jobs/companies/bigco/online-data-analyst-kosovo-albanian-language-GCBWopzD</loc></url>
<url><loc>https://www.talenta.jobs/companies/acme-tech-kosovo/python-developer-Ab3dEf9h</loc></url>
<url><loc>https://www.talenta.jobs/companies/exampleco-albania/devops-engineer-Ab3dEf9i</loc></url>
<url><loc>https://www.talenta.jobs/companies/bigco/support-engineer-tirane-prishtine-Ab3dEf9j</loc></url>
<url><loc>https://evil.example.com/companies/acme-labs/backend-engineer-XHNL8o9M</loc></url>
<url><loc>http://www.talenta.jobs/companies/acme-labs/backend-engineer-XHNL8o9M</loc></url>
<url><loc>https://www.talenta.jobs/companies/acme-labs/tooshort</loc></url>
</urlset>`;

await test('talenta: only an explicit provider: entry routes to it; one request, the sitemap, no redirects followed', async () => {
  const talenta = providers.get('talenta');
  assert.deepEqual(talenta.detect({ name: 'Talenta', provider: 'talenta' }), { url: 'https://www.talenta.jobs/sitemap.xml' });
  assert.equal(talenta.detect({ name: 'x', careers_url: 'https://www.talenta.jobs/jobs' }), null);
  const calls = [];
  const jobs = await talenta.fetch({ name: 'Talenta', provider: 'talenta' }, { ...stubCtx({}), async fetchText(url, opts) { calls.push({ url, opts }); return TALENTA_SITEMAP; } });
  assert.equal(jobs.length, 7, 'company pages, listing pages, other hosts, plain HTTP and malformed paths are not postings');
  assert.deepEqual(calls.map((c) => [c.url, c.opts.redirect]), [['https://www.talenta.jobs/sitemap.xml', 'error']]);
});

await test('talenta: title and employer from the slugs; a place named in them is the location, else the board\'s two countries', async () => {
  const { parseTalentaSitemap } = await import('./providers/talenta.mjs');
  assert.deepEqual(parseTalentaSitemap(TALENTA_SITEMAP), [
    { title: 'Senior Backend Engineer', company: 'Acme Labs', location: 'Kosovo or Albania', url: 'https://www.talenta.jobs/companies/acme-labs/senior-backend-engineer-XHNL8o9M' },
    { title: 'QA Engineer Prishtine', company: 'Exampleco', location: 'Prishtina, Kosovo', url: 'https://www.talenta.jobs/companies/exampleco/qa-engineer-prishtine-a-b_c-1Z' },
    { title: 'Shitese Prizren Gjakove', company: 'Bigco', location: 'Kosovo', url: 'https://www.talenta.jobs/companies/bigco/shitese-prizren-gjakove-zv_0hCsP' },
    { title: 'Online Data Analyst Kosovo Albanian Language', company: 'Bigco', location: 'Kosovo', url: 'https://www.talenta.jobs/companies/bigco/online-data-analyst-kosovo-albanian-language-GCBWopzD' },
    { title: 'Python Developer', company: 'Acme Tech Kosovo', location: 'Kosovo', url: 'https://www.talenta.jobs/companies/acme-tech-kosovo/python-developer-Ab3dEf9h' },
    { title: 'Devops Engineer', company: 'Exampleco Albania', location: 'Albania', url: 'https://www.talenta.jobs/companies/exampleco-albania/devops-engineer-Ab3dEf9i' },
    { title: 'Support Engineer Tirane Prishtine', company: 'Bigco', location: 'Kosovo or Albania', url: 'https://www.talenta.jobs/companies/bigco/support-engineer-tirane-prishtine-Ab3dEf9j' },
  ]);
  assert.deepEqual(parseTalentaSitemap('<urlset></urlset>'), []);
  assert.deepEqual(parseTalentaSitemap(''), []);
  assert.throws(() => parseTalentaSitemap('<!DOCTYPE html><title>Vercel Security Checkpoint</title>'), /not a sitemap/);
});

console.log('\n▸ filters + dedup (lib/filter.mjs, the code scan.mjs runs)');

const { makeKeep, dedupKey, titleKey, locationMatches, normalizeTitle } = await import('./lib/filter.mjs');
const { applyLedger } = await import('./lib/ledger.mjs');

await test('title_include / title_exclude behave', () => {
  const keep = makeKeep({ title_include: ['backend', 'full stack'], title_exclude: ['director'] });
  assert.equal(keep({ title: 'Backend Engineer', location: 'Remote' }), null);
  assert.equal(keep({ title: 'Marketing Lead', location: 'Remote' }), 'title');
  assert.equal(keep({ title: 'Backend Director', location: 'Remote' }), 'title_exclude');
});

await test('US-only postings are excluded by phrase', () => {
  const keep = makeKeep({ exclude: ['US only', 'security clearance'] });
  assert.equal(keep({ title: 'Backend Eng', location: 'Remote', description: 'Remote, US only.' }), 'exclude');
  assert.equal(keep({ title: 'Backend Eng', location: 'Remote', description: 'Remote, EU.' }), null);
});

await test('remote postings bypass the location allowlist', () => {
  const keep = makeKeep({ location_include: ['europe', 'kosovo'] });
  assert.equal(keep({ title: 'Backend Eng', location: 'Remote — Worldwide' }), null, 'remote should pass');
  assert.equal(keep({ title: 'Backend Eng', location: 'Prishtinë, Kosovo' }), null, 'allowlisted city should pass');
  assert.equal(keep({ title: 'Backend Eng', location: 'Austin, TX' }), 'location', 'non-remote non-EU should fail');
});

await test('short title needles match whole words only', () => {
  const keep = makeKeep({ title_include: ['api', 'qa', ' go ', 'rag', 'backend'] });
  assert.equal(keep({ title: 'API Engineer', location: 'Remote' }), null);
  assert.equal(keep({ title: 'Consultant (Capital raising)', location: 'Remote' }), 'title', '"api" inside "Capital"');
  assert.equal(keep({ title: 'QA Automation Engineer', location: 'Remote' }), null);
  assert.equal(keep({ title: 'Go Developer', location: 'Remote' }), null);
  assert.equal(keep({ title: 'Django Developer', location: 'Remote' }), 'title', '"go" inside "Django"');
  assert.equal(keep({ title: 'Storage Engineer', location: 'Remote' }), 'title', '"rag" inside "Storage"');
  assert.equal(keep({ title: 'Backend/RAG Engineer', location: 'Remote' }), null);
});

await test('an empty location passes only on a remote_board entry', () => {
  const keep = makeKeep({ location_include: ['europe'] });
  assert.equal(keep({ title: 'Backend Eng', location: '' }, { remote_board: true }), null);
  assert.equal(keep({ title: 'Backend Eng', location: '' }, {}), 'location');
  assert.equal(keep({ title: 'Backend Eng', location: 'USA' }, { remote_board: true }), 'location', 'a stated restriction still counts');
});

await test('country codes match as upper-case whole words only', () => {
  const codes = ['de', 'pt', 'eu', 'germany'];
  assert.equal(locationMatches('Lisbon, PT', codes), true);
  assert.equal(locationMatches('Munich, DE', codes), true);
  assert.equal(locationMatches('EU timezones', codes), true);
  assert.equal(locationMatches('Dresden', codes), false);
  assert.equal(locationMatches('Rio de Janeiro', codes), false);
  assert.equal(locationMatches('Sweden', codes), false);
  assert.equal(locationMatches('Berlin, Germany', codes), true, 'long needles stay case-insensitive substrings');
});

await test('dedup collapses tracking params, trailing slash and case', () => {
  const a = dedupKey({ url: 'https://Jobs.Example.com/eng/12/?utm_source=remoteok&gh_src=x' });
  const b = dedupKey({ url: 'https://jobs.example.com/eng/12#apply' });
  assert.equal(a, b, `keys differ:\n  ${a}\n  ${b}`);
});

await test('dedup keeps genuinely different postings apart', () => {
  assert.notEqual(
    dedupKey({ url: 'https://jobs.example.com/eng/12' }),
    dedupKey({ url: 'https://jobs.example.com/eng/13' }),
  );
});

await test('dedup falls back to company|title on a malformed URL', () => {
  assert.equal(dedupKey({ url: 'not a url', company: 'Acme', title: 'Dev' }), 'acme|dev');
});

await test('titleKey merges the same opening across boards, never across employers', () => {
  assert.equal(normalizeTitle('Senior Backend Developer (m/w/d) – Remote'), 'seniorbackenddeveloperremote');
  assert.equal(normalizeTitle('Fullstack Engineer (H/U/M/A/N) full-time'), 'fullstackengineerfulltime');
  assert.equal(titleKey({ company: 'Proxify AB', title: 'Senior Backend Developer (Python)' }), titleKey({ company: 'Proxify', title: 'Senior Backend Developer (Python)' }));
  assert.notEqual(titleKey({ company: 'Acme', title: 'Backend Engineer' }), titleKey({ company: 'Beta', title: 'Backend Engineer' }));
  assert.equal(titleKey({ company: 'RemoteOK', title: 'Backend Engineer' }, 'RemoteOK'), null, 'board name as company is unknown employer');
  assert.equal(titleKey({ company: '', title: 'Backend Engineer' }), null);
});

await test('ledger: firstSeen sticks, gone rows are carried for retain_days then dropped', () => {
  const day = 86_400_000;
  const t0 = Date.parse('2026-11-01T05:00:00Z');
  const ledger = { version: 1, entries: {} };
  const a = { title: 'A', company: 'X', url: 'https://x/a' };
  const b = { title: 'B', company: 'Y', url: 'https://y/b' };
  let r = applyLedger(ledger, new Map([['a', a], ['b', b]]), { now: t0, retainDays: 7 });
  assert.equal(r.newCount, 2);
  assert.deepEqual(r.jobs.map((j) => j.firstSeen), [t0, t0]);
  r = applyLedger(ledger, new Map([['a', a]]), { now: t0 + 2 * day, retainDays: 7 });
  assert.equal(r.newCount, 0);
  assert.equal(r.carried, 1, 'b is carried');
  const carried = r.jobs.find((j) => j.url === b.url);
  assert.equal(carried.seenToday, false);
  assert.equal(carried.firstSeen, t0);
  assert.equal(r.jobs.find((j) => j.url === a.url).firstSeen, t0, 'firstSeen does not move');
  r = applyLedger(ledger, new Map([['a', a]]), { now: t0 + 10 * day, retainDays: 7 });
  assert.equal(r.carried, 0, 'b has aged out of the retain window');
  assert.ok(ledger.entries.b, 'but is still remembered, so it will not count as new if it returns');
  r = applyLedger(ledger, new Map([['a', a]]), { now: t0 + 100 * day, retainDays: 7 });
  assert.equal(ledger.entries.b, undefined, 'pruned after PRUNE_DAYS');
});

await test('ledger: by default a vanished row is dropped at once; `keep` carries it while its application is open', () => {
  const t0 = Date.UTC(2026, 0, 1); const day = 86_400_000;
  const ledger = { version: 1, entries: {} };
  const a = { title: 'A', company: 'X', url: 'https://x/a' };
  const b = { title: 'B', company: 'Y', url: 'https://y/b' };
  applyLedger(ledger, new Map([['a', a], ['b', b]]), { now: t0 });
  let r = applyLedger(ledger, new Map([['a', a]]), { now: t0 + day });
  assert.equal(r.carried, 0, 'retain_days defaults to 0: b is gone the scan it vanishes');
  assert.ok(ledger.entries.b, 'but remembered, so it is not new if it comes back');
  const open = new Set([b.url]);
  r = applyLedger(ledger, new Map([['a', a]]), { now: t0 + 30 * day, keep: (j) => open.has(j.url) });
  assert.equal(r.carried, 1, 'an open application keeps b past any retain window');
  assert.equal(r.jobs.find((j) => j.url === b.url).seenToday, false, 'and it is marked gone');
  open.clear();
  r = applyLedger(ledger, new Map([['a', a]]), { now: t0 + 31 * day, keep: (j) => open.has(j.url) });
  assert.equal(r.carried, 0, 'closing the application drops the row at the next scan');
});

// ───────────────────────── fetch-jd: posting page → readable text ─────────────────────────
const { extractJobText, looksLikeChallenge, selectRows, urlKey } = await import('./fetch-jd.mjs');

await test('fetch-jd prefers JSON-LD JobPosting.description and strips its markup', () => {
  const desc = '<p>We need <b>Kubernetes</b> and Go.</p><ul><li>Terraform</li><li>AWS</li></ul>' + ' filler'.repeat(40);
  const html = `<html><head><title>Role · Acme</title><script type="application/ld+json">${JSON.stringify({ '@type': 'JobPosting', title: 'Platform Engineer', hiringOrganization: { name: 'Acme' }, description: desc })}</script></head><body><nav>Jobs Login</nav><main>short</main></body></html>`;
  const r = extractJobText(html);
  assert.equal(r.method, 'ld+json');
  assert.equal(r.title, 'Role · Acme');
  assert.match(r.text, /^Platform Engineer · Acme/);
  assert.match(r.text, /Kubernetes and Go\./);
  assert.match(r.text, /\nTerraform\nAWS/);
  assert.doesNotMatch(r.text, /<|Login/);
});

await test('fetch-jd falls back to <main>, dropping nav/header/footer/script', () => {
  const body = 'Responsibilities: build APIs in .NET and PostgreSQL. '.repeat(12);
  const html = `<html><body><header>Menu</header><script>var x = "Rust";</script><main><h1>Backend Dev</h1><p>${body}</p></main><footer>© Acme · Careers</footer></body></html>`;
  const r = extractJobText(html);
  assert.equal(r.method, 'main');
  assert.match(r.text, /Backend Dev\n/);
  assert.match(r.text, /\.NET and PostgreSQL/);
  assert.doesNotMatch(r.text, /Menu|Rust|Careers/);
});

await test('fetch-jd recognises a bot wall and does not store it as a description', () => {
  assert.equal(looksLikeChallenge('Just a moment... Checking your browser before accessing the site.'), true);
  assert.equal(looksLikeChallenge('Senior Engineer. You will build services in Go. '.repeat(40)), false);
});

await test('fetch-jd row selection matches jobs.md numbering (1-based) and --since', () => {
  const now = Date.now();
  const jobs = [{ url: 'a', postedAt: now }, { url: 'b', postedAt: now - 10 * 86400000 }, { url: 'c', postedAt: null }, { url: 'd', postedAt: null, firstSeen: now }];
  assert.deepEqual(selectRows(jobs, { ids: [2, 3] }).map((r) => r.idx), [2, 3]);
  assert.deepEqual(selectRows(jobs, { top: 1 }).map((r) => r.url), ['a']);
  assert.deepEqual(selectRows(jobs, { since: 7 }).map((r) => r.url), ['a', 'd'], 'undated rows count from when the scan first saw them');
  assert.deepEqual(selectRows(jobs, { all: true }).length, 4);
  assert.deepEqual(selectRows(jobs, {}).length, 0, 'no selector selects nothing');
  const walled = [...jobs, { url: 'e', source: 'talenta', firstSeen: now }];
  assert.deepEqual(selectRows(walled, { all: true }).length, 4, 'a sweep leaves alone a source whose pages are behind a checkpoint');
  assert.deepEqual(selectRows(walled, { since: 7 }).map((r) => r.url), ['a', 'd']);
  assert.deepEqual(selectRows(walled, { ids: [5] }).map((r) => r.url), ['e'], 'asking for the row by number still tries it');
  assert.equal(urlKey(' https://x.y/z '), urlKey('https://x.y/z'), 'key ignores surrounding whitespace');
  assert.equal(urlKey('https://x.y/z').length, 16);
});

console.log('\n▸ postings added by hand (lib/manual.mjs, lib/render.mjs)');
const { mergeManual, upsertManual, removeManual, manualKey } = await import('./lib/manual.mjs');
const { renderMarkdown } = await import('./lib/render.mjs');

await test('manual: a hand-added posting is a row of its own; when a board lists the same opening it absorbs that row', () => {
  const board = { title: 'Backend Developer (m/w/d)', company: 'Acme GmbH', location: 'Remote', url: 'https://boards.example/acme/1', source: 'remotive', postedAt: 5, salary: null, description: 'the body the feed shipped' };
  const seen = new Map([['boards.example/acme/1', board]]);
  const byTitle = new Map([[titleKey(board, 'Remotive'), 'boards.example/acme/1']]);
  const r = mergeManual(seen, byTitle, [
    { title: 'C# Developer', company: 'Vexcash AG', location: 'Remote', url: 'https://join.com/companies/vexcash/1?utm_source=x' },
    { title: 'Backend Developer', company: 'Acme', url: 'https://acme.example/careers/backend' },
    { title: 'Backend Developer', company: 'Acme', url: 'https://acme.example/careers/backend-again' },
  ]);
  assert.deepEqual(r, { kept: 2, merged: 1, absorbed: ['boards.example/acme/1'] });
  assert.deepEqual([...seen.keys()].sort(), ['acme.example/careers/backend', 'join.com/companies/vexcash/1'], 'one row per opening, under the hand-added link');
  const own = seen.get('join.com/companies/vexcash/1');
  assert.equal(own.source, 'manual');
  assert.equal(own.postedAt, null);
  const merged = seen.get('acme.example/careers/backend');
  assert.equal(merged.url, 'https://acme.example/careers/backend');
  assert.deepEqual(merged.alsoAt, [{ url: 'https://boards.example/acme/1', source: 'remotive' }]);
  assert.equal(merged.description, 'the body the feed shipped');
  assert.equal(merged.postedAt, 5);
});

await test('manual: the same URL replaces its entry and keeps when it was added; remove takes it out', () => {
  let list = upsertManual([], { title: 'A', company: 'X', url: 'https://x.example/job/1', addedAt: '2026-11-01T00:00:00.000Z' });
  list = upsertManual(list, { title: 'A (m/f/d)', company: 'X', url: 'https://x.example/job/1/?ref=mail', addedAt: '2026-11-05T00:00:00.000Z' });
  assert.equal(list.length, 1);
  assert.equal(list[0].title, 'A (m/f/d)');
  assert.equal(list[0].addedAt, '2026-11-01T00:00:00.000Z');
  assert.equal(manualKey(list[0]), 'x.example/job/1');
  assert.deepEqual(removeManual(list, 'https://x.example/job/1'), []);
});

await test('render: jobs.md comes out of the jobs.json document, numbered like its rows', () => {
  const scannedAt = '2026-11-05T05:00:00.000Z'; const t = Date.parse(scannedAt);
  const md = renderMarkdown({
    scannedAt,
    summary: { newToday: 1, carried: 1, retainDays: 7, raw: 9, dropped: 6, merged: 0, seededDescriptions: 1, sources: 2 },
    stats: [{ name: 'Remotive', status: 'ok', count: 2, raw: 9, dropped: { title: 6 } }, { name: 'Added by hand', status: 'ok', count: 1, raw: 1, dropped: {} }],
    jobs: [
      { title: 'A | B', company: 'X', location: '', url: 'https://x/1', source: 'remotive', postedAt: t, firstSeen: t, lastSeen: t, seenToday: true },
      { title: 'Old', company: 'Y', location: 'Remote', url: 'https://y/2', source: 'remotive', postedAt: null, firstSeen: t - 3 * 86400000, lastSeen: t - 86400000, seenToday: false },
      { title: 'By hand', company: 'Z', location: 'Remote', url: 'https://z/3', source: 'manual', postedAt: null, firstSeen: t + 3600000, lastSeen: t + 3600000, seenToday: true },
    ],
  });
  assert.match(md, /3 unique postings from 2\/2 sources: 1 new today, 1 no longer listed but kept/);
  assert.match(md, /\| 1 \| \[A \\\| B\]\(https:\/\/x\/1\) \| X \| — \| 2026-11-05 \| \*\*new\*\* \|/);
  assert.match(md, /\| 2 \| .* \| gone since 2026-11-04 \|/);
  assert.match(md, /\| 3 \| \[By hand\]\(https:\/\/z\/3\) \| Z \| Remote \| — \| 2026-11-05 \| — \| manual \|/);
  assert.match(md, /\| Remotive \| ok \| 2 \| 9 \| title 6 \|/);
});

await test('fetch-jd reports what a JobPosting states about itself, for add-job.mjs', () => {
  const ld = JSON.stringify({ '@type': 'JobPosting', title: 'Developer C# / .NET', hiringOrganization: { name: 'Vexcash AG' }, jobLocation: { address: { addressLocality: 'Berlin' } }, description: '<p>' + 'You will maintain .NET services. '.repeat(12) + '</p>' });
  const r = extractJobText(`<html><head><title>Job | JOIN</title><script type="application/ld+json">${ld}</script></head><body></body></html>`);
  assert.deepEqual(r.posting, { title: 'Developer C# / .NET', company: 'Vexcash AG', location: 'Berlin' });
  assert.equal(extractJobText('<html><body><main>' + 'plain page. '.repeat(60) + '</main></body></html>').posting, undefined);
});

console.log(`\n${fail.length ? '✖' : '▸'} ${pass} passed, ${fail.length} failed\n`);
process.exit(fail.length ? 1 : 0);

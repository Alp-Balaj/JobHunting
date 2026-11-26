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

// Avature: a server-rendered search page, ten results a page, paged by jobOffset.
const avCard = (id, title, place) => `<article class="article article--result"><div class="article__header"><h3 class="article__header__text__title"><a href="https://jobs.acme.example/en_US/careers/JobDetail/x/${id}"> ${title} </a></h3><div class="article__header__text__subtitle"> <span> ${place} </span> <span> Experienced </span></div></div></article>`;
const avPage = (ids, total) => `<html><body>${ids.map((i) => avCard(i, `Role &amp; ${i}`, 'Pristina - Kosovo')).join('')}<div>1-10 of ${total} </div></body></html>`;
const AVATURE = { name: 'Acme', careers_url: 'https://jobs.acme.example/en_US/careers?icid=top', provider: 'avature' };
const avCtx = (pages) => { const calls = []; return { calls, sleep: async () => {}, async fetchText(url, opts) {
  calls.push({ url, opts }); const off = Number(new URL(url).searchParams.get('jobOffset')); return pages[off / 10] ?? avPage([], 0); } }; };
const range = (a, b) => Array.from({ length: b - a }, (_, i) => a + i);

await test('avature: only an explicit provider: avature reaches it; the search path comes from careers_url', () => {
  assert.equal(resolveProvider({ name: 'x', careers_url: 'https://jobs.acme.example/en_US/careers' }, providers), null);
  const r = resolveProvider(AVATURE, providers);
  assert.ok(r && 'provider' in r && r.provider.id === 'avature');
});

await test('avature: walks the pages to the stated total, rows read as City, Country, no redirects, off-host links dropped', async () => {
  const p1 = avPage(range(0, 10), 13).replace('</body>', `${avCard(99, 'Elsewhere', 'X - Y').replace('jobs.acme.example', 'evil.example')}</body>`);
  const ctx = avCtx([p1, avPage(range(10, 13), 13)]);
  const jobs = await providers.get('avature').fetch(AVATURE, ctx);
  assert.equal(jobs.length, 13);
  assert.deepEqual(jobs[0], { title: 'Role & 0', url: 'https://jobs.acme.example/en_US/careers/JobDetail/x/0', company: 'Acme', location: 'Pristina, Kosovo' });
  assert.equal(ctx.calls.length, 2, 'stops at the stated total');
  assert.equal(ctx.calls[1].url, 'https://jobs.acme.example/en_US/careers/SearchJobs/?jobRecordsPerPage=10&jobOffset=10');
  assert.ok(ctx.calls.every((c) => c.opts.redirect === 'error'));
});

await test('avature: a page with nothing new stops the walk; max_pages and a health probe stop it sooner', async () => {
  const same = avPage(range(0, 10), 900);
  const loop = avCtx([same, same, same]);
  assert.equal((await providers.get('avature').fetch(AVATURE, loop)).length, 10); assert.equal(loop.calls.length, 2);
  const many = range(0, 50).map((p) => avPage(range(p * 10, p * 10 + 10), 900));
  const capped = avCtx(many); const warn = console.warn; let warned = ''; console.warn = (m) => { warned += m; };
  try { assert.equal((await providers.get('avature').fetch({ ...AVATURE, max_pages: 3 }, capped)).length, 30); } finally { console.warn = warn; }
  assert.equal(capped.calls.length, 3); assert.match(warned, /raise max_pages/);
  const probe = avCtx(many); await providers.get('avature').fetch(AVATURE, { ...probe, maxPages: 1 });
  assert.equal(probe.calls.length, 1);
});

await test('avature: a page without a result list says so, a bad careers_url never reaches the network', async () => {
  const av = providers.get('avature');
  await assert.rejects(() => av.fetch(AVATURE, stubCtx({ acme: '<html>maintenance</html>' })), /no result list/);
  for (const bad of ['http://jobs.acme.example/en_US/careers', 'https://localhost/en_US/careers', 'not a url', null]) {
    await assert.rejects(() => av.fetch({ ...AVATURE, careers_url: bad }, stubCtx({})), /cannot derive the search page/);
  }
});

// Zoho Recruit: the list is entity-encoded JSON in <input id="jobs">; a posting page holds its record in a JS string.
const zohoList = (rows) => `<html><body><input type="hidden" value="${JSON.stringify(rows).replace(/"/g, '&#34;').replace(/&(?!#34;)/g, '&amp;')}" id="jobs"></body></html>`;
const zohoPage = (row) => `<script>var jobs = JSON.parse('${JSON.stringify([row]).replace(/\\/g, '\\\\').replace(/"/g, '\\x22').replace(/'/g, "\\'")}');</script>`;
const ZOHO = { name: 'Acme', careers_url: 'https://acme.zohorecruit.com/jobs/Careers' };

await test('zohorecruit: claims a career site on any Zoho region, nothing else', () => {
  for (const url of ['https://acme.zohorecruit.com/jobs/Careers', 'https://acme.zohorecruit.eu/jobs/Careers/123/Dev']) {
    const r = resolveProvider({ name: 'x', careers_url: url }, providers);
    assert.ok(r && 'provider' in r && r.provider.id === 'zohorecruit', `${url} was not claimed`);
  }
  const zoho = providers.get('zohorecruit');
  assert.equal(zoho.detect({ careers_url: 'https://acme.zohorecruit.eu/jobs/Careers/123/Dev' }).url, 'https://acme.zohorecruit.eu/jobs/Careers');
  for (const bad of ['http://acme.zohorecruit.com/jobs/Careers', 'https://acme.zohorecruit.com.evil.example/jobs/Careers', 'https://acme.zohorecruit.com/recruit/Portal.na', 'not a url', null, 42]) {
    assert.equal(zoho.detect({ careers_url: bad }), null, `claimed ${bad}`);
  }
});

await test('zohorecruit: list rows → posting links with the site\'s slug, unpublished and id-less rows dropped, no redirects', async () => {
  const calls = [];
  const ctx = { async fetchText(url, opts) { calls.push({ url, opts }); return zohoList([
    { id: '702378000006153003', Posting_Title: 'Senior Frontend (Angular) Developer', City: 'Prishtine', Country: 'Kosovo', Publish: true },
    { id: '702378000005238077', Posting_Title: 'Senior Backend Developer', City: '', Publish: true },
    { id: '1', Posting_Title: 'Bad id', Publish: true },
    { id: '702378000000000009', Posting_Title: 'Hidden', Publish: false },
  ]); } };
  const jobs = await providers.get('zohorecruit').fetch(ZOHO, ctx);
  assert.deepEqual(jobs, [
    { title: 'Senior Frontend (Angular) Developer', url: 'https://acme.zohorecruit.com/jobs/Careers/702378000006153003/Senior-Frontend-Angular-Developer', company: 'Acme', location: 'Prishtine, Kosovo' },
    { title: 'Senior Backend Developer', url: 'https://acme.zohorecruit.com/jobs/Careers/702378000005238077/Senior-Backend-Developer', company: 'Acme', location: '' },
  ]);
  assert.equal(calls.length, 1, 'no posting pages without fetchDetails');
  assert.equal(calls[0].opts.redirect, 'error');
});

await test('zohorecruit: fetchDetails reads only unlocated rows; an office the text names becomes the location', async () => {
  const pages = {
    '/702378000000000001/': zohoPage({ Posting_Title: 'Backend', Job_Description: '<p>Join our team in Prishtina, Kosova. It\'s Java.</p>' }),
    '/702378000000000002/': zohoPage({ Posting_Title: 'Data', Job_Description: '<p>Headquartered in Detroit.</p>' }),
  };
  const seen = [];
  const ctx = { sleep: async () => {}, async fetchText(url, opts) {
    seen.push(url); assert.equal(opts.redirect, 'error');
    if (url.endsWith('/jobs/Careers')) return zohoList([
      { id: '702378000000000001', Posting_Title: 'Backend' }, { id: '702378000000000002', Posting_Title: 'Data' },
      { id: '702378000000000003', Posting_Title: 'Sales', City: 'Detroit', Country: 'United States' }]);
    return pages[Object.keys(pages).find((k) => url.includes(k))];
  } };
  const jobs = await providers.get('zohorecruit').fetch({ ...ZOHO, fetchDetails: true, offices: { 'Prishtina, Kosovo': ['prishtin', 'kosov'] } }, ctx);
  assert.equal(seen.length, 3, 'the located row is not read');
  assert.deepEqual(jobs.map((j) => j.location), ['Prishtina, Kosovo', '', 'Detroit, United States']);
  assert.match(jobs[0].description, /Join our team in Prishtina, Kosova\. It's Java\./);
  const probe = await providers.get('zohorecruit').fetch({ ...ZOHO, fetchDetails: true }, { ...ctx, maxPages: 1 });
  assert.equal(probe.length, 3); assert.equal(seen.length, 4, 'a health probe reads no posting pages');
});

await test('zohorecruit: an empty page is [], a page without the list says so, a bad URL never reaches the network', async () => {
  const zoho = providers.get('zohorecruit');
  assert.deepEqual(await zoho.fetch(ZOHO, stubCtx({ zohorecruit: '' })), []);
  assert.deepEqual(await zoho.fetch(ZOHO, stubCtx({ zohorecruit: '<input type="hidden" value="" id="jobs">' })), []);
  await assert.rejects(() => zoho.fetch(ZOHO, stubCtx({ zohorecruit: '<html>login</html>' })), /no <input id="jobs">/);
  await assert.rejects(() => zoho.fetch({ name: 'Evil', careers_url: 'https://evil.example.com/jobs/Careers', provider: 'zohorecruit' }, stubCtx({})), /cannot derive the career site/);
});

// The a16z board ships its rows inside the React payload: string chunks pushed onto self.__next_f.
const a16zPage = (data) => {
  const payload = `1:["$","div",null,{"initialData":${JSON.stringify(data)},"initialFilterKey":"{}"}]`;
  const cut = Math.floor(payload.length / 2); // the site splits the payload across chunks
  return `<html><body><script>self.__next_f.push([1,${JSON.stringify(payload.slice(0, cut))}])</script><script>self.__next_f.push([1,${JSON.stringify(payload.slice(cut))}])</script></body></html>`;
};
const a16zRow = (over) => ({ id: 'ats:1', title: 'Backend Engineer', apply_url: 'https://job-boards.greenhouse.io/acme/jobs/1', locations: ['Kosovo'], remote: false, active: true, company_name: 'Acme', company_slug: 'acme', posted_at: '2026-11-12T10:00:00.000Z', ...over });
const A16Z = { name: 'a16z portfolio', provider: 'a16z' };

await test('a16z: only an explicit provider: a16z reaches it; a query becomes the board\'s own filter URL', async () => {
  const { a16zQueryUrl } = await import('./providers/a16z.mjs');
  const r = resolveProvider(A16Z, providers);
  assert.ok(r && 'provider' in r && r.provider.id === 'a16z');
  assert.equal(providers.get('a16z').detect({ name: 'x', careers_url: 'https://jobs.a16z.com/jobs' }), null);
  assert.equal(a16zQueryUrl({ title: 'full stack', roles: ['engineering', 'software-engineer'], locations: 'continent:eu', remote: true, posted_days: 7 }),
    'https://jobs.a16z.com/jobs?titlePrefix=full+stack&jobTypes=engineering&jobTypes=software-engineer&locations=continent%3Aeu&remoteOnly=true&postedSince=P7D');
  assert.equal(a16zQueryUrl({ remote: 'hybrid-or-remote', locations: ['country:xk'] }), 'https://jobs.a16z.com/jobs?locations=country%3Axk&hybridOrRemoteOnly=true');
  for (const bad of [{}, { remote: false }, { roles: ['a&b=c'] }, { posted_days: 0 }, { remote: 'sometimes' }, { role: ['engineering'] }, 'remote', null]) {
    assert.throws(() => a16zQueryUrl(bad), /^Error: a16z: /, `accepted ${JSON.stringify(bad)}`);
  }
});

await test('a16z: rows link to the employer\'s posting, a remote row says so, a place listed twice is listed once', async () => {
  const { parseA16zPage } = await import('./providers/a16z.mjs');
  const { total, jobs } = parseA16zPage(a16zPage({ total: 40, jobs: [
    a16zRow({ id: 'ats:1', salary_min: 90000, salary_max: 120000, salary_currency: 'usd' }),
    a16zRow({ id: 'ats:2', title: 'Full Stack Engineer', apply_url: 'https://jobs.ashbyhq.com/acme/9f3c/application', remote: true, locations: ['Paris', 'Paris, Ile-de-France, France', 'Kosovo'] }),
    a16zRow({ id: 'ats:3', title: 'Developer "API" {x}', apply_url: 'https://acme.wd1.myworkdayjobs.com/Acme/job/Remote/Dev_JR1/apply', remote: true, locations: ['Remote, Europe'], posted_at: null }),
    a16zRow({ id: 'ats:4', title: 'No link', apply_url: 'javascript:alert(1)' }),
    a16zRow({ id: 'ats:5', title: 'Nowhere to go', apply_url: 'http://acme.example/jobs/5', company_slug: '../evil' }),
    a16zRow({ id: 'ats:6', title: 'Closed', active: false }),
    a16zRow({ id: 'ats:7', title: '  ' }),
  ] }));
  assert.equal(total, 40);
  assert.deepEqual(jobs, [
    { title: 'Backend Engineer', url: 'https://job-boards.greenhouse.io/acme/jobs/1', company: 'Acme', location: 'Kosovo', id: 'ats:1', postedAt: Date.parse('2026-11-12T10:00:00.000Z'), salary: { min: 90000, max: 120000, currency: 'USD' } },
    { title: 'Full Stack Engineer', url: 'https://jobs.ashbyhq.com/acme/9f3c', company: 'Acme', location: 'Remote: Paris, Ile-de-France, France; Kosovo', id: 'ats:2', postedAt: Date.parse('2026-11-12T10:00:00.000Z') },
    { title: 'Developer "API" {x}', url: 'https://acme.wd1.myworkdayjobs.com/Acme/job/Remote/Dev_JR1', company: 'Acme', location: 'Remote, Europe', id: 'ats:3' },
    { title: 'No link', url: 'https://jobs.a16z.com/jobs/acme', company: 'Acme', location: 'Kosovo', id: 'ats:4', postedAt: Date.parse('2026-11-12T10:00:00.000Z') },
  ]);
  assert.deepEqual(parseA16zPage(a16zPage({ total: 0, jobs: [] })), { total: 0, jobs: [] });
  assert.throws(() => parseA16zPage('<html>checkpoint</html>'), /no initialData\.jobs/);
});

await test('a16z: one request per query, the same opening from two queries is one row, a health probe asks one, no redirects', async () => {
  const calls = [];
  const full = Array.from({ length: 25 }, (_, i) => a16zRow({ id: `ats:${i}`, title: `Engineer ${i}`, apply_url: `https://job-boards.greenhouse.io/acme/jobs/${i}` }));
  const mk = () => ({ sleep: async () => {}, async fetchText(url, opts) {
    calls.push({ url, opts });
    return url.includes('country%3Axk') ? a16zPage({ total: 2, jobs: [a16zRow({ id: 'ats:3' }), a16zRow({ id: 'ats:x', title: 'Only in Kosovo' })] }) : a16zPage({ total: 300, jobs: full });
  } });
  const entry = { ...A16Z, queries: [{ remote: true, roles: ['engineering'] }, { locations: ['country:xk'] }] };
  const warned = []; const warn = console.warn; console.warn = (m) => warned.push(String(m));
  let jobs;
  try { jobs = await providers.get('a16z').fetch(entry, mk()); } finally { console.warn = warn; }
  assert.equal(calls.length, 2); assert.ok(calls.every((c) => c.opts.redirect === 'error' && c.url.startsWith('https://jobs.a16z.com/jobs?')));
  assert.equal(jobs.length, 26); assert.ok(jobs.every((j) => !('id' in j)));
  assert.equal(jobs.filter((j) => j.url.endsWith('/jobs/3')).length, 1);
  assert.equal(warned.length, 1); assert.match(warned[0], /matches 300, the board serves the 25 newest/);
  calls.length = 0;
  await providers.get('a16z').fetch(entry, { ...mk(), maxPages: 1 }); assert.equal(calls.length, 1);
  calls.length = 0;
  await providers.get('a16z').fetch(A16Z, mk()); assert.equal(calls.length, 1); assert.match(calls[0].url, /remoteOnly=true.*postedSince=P7D/);
  calls.length = 0;
  await assert.rejects(() => providers.get('a16z').fetch({ ...A16Z, queries: [{ remote: true }, { nope: 1 }] }, mk()), /unknown query key "nope"/);
  assert.equal(calls.length, 0, 'a bad query must stop the entry before any request');
});

// A Consider board: the page states the board and a CSRF token and sets a session cookie; the search wants all three back.
const CONSIDER = { name: 'Sequoia portfolio', provider: 'consider', careers_url: 'https://jobs.acme-vc.example/jobs?remoteOnly=true' };
const considerPage = '<html><script>window.serverInitialData = {"fixedBoard":"acme-vc","csrfToken":"ZdvKhFNh-CPP1UGg4J2U","board":{"id":"acme-vc","isParent":true},"clientConfig":{}};</script></html>';
const considerRow = (over) => ({ title: 'Backend Engineer', url: 'https://job-boards.greenhouse.io/acme/jobs/1', applyUrl: 'https://job-boards.greenhouse.io/acme/jobs/1', companyName: 'Acme', companySlug: 'acme', jobId: '1', locations: ['Kosovo'], remote: false, timeStamp: '2026-11-12T10:00:00Z', ...over });
const considerCtx = (pages) => {
  const calls = [];
  return { calls, sleep: async () => {},
    async fetchResponse(url, opts) {
      calls.push({ url, opts });
      const headers = new Headers({ 'content-type': 'text/html' });
      headers.append('set-cookie', 'session=abc; path=/; httponly'); headers.append('set-cookie', 'session.sig=def; path=/; secure');
      return new Response(considerPage, { status: 200, headers });
    },
    async fetchJson(url, opts) { calls.push({ url, opts, body: JSON.parse(opts.body) }); return pages(JSON.parse(opts.body)); },
    async fetchText() { throw new Error('stub: fetchText unused'); },
  };
};

await test('consider: only an explicit provider: consider with an https board address reaches it; a query becomes the search\'s own', async () => {
  const { considerQuery } = await import('./providers/consider.mjs');
  const r = resolveProvider(CONSIDER, providers);
  assert.ok(r && 'provider' in r && r.provider.id === 'consider');
  const consider = providers.get('consider');
  assert.equal(consider.detect(CONSIDER).url, 'https://jobs.acme-vc.example/jobs');
  for (const bad of [{ careers_url: 'https://jobs.sequoiacap.com/jobs' }, { provider: 'consider', careers_url: 'http://jobs.acme-vc.example/jobs' }, { provider: 'consider', careers_url: 'https://u:p@jobs.acme-vc.example/jobs' }, { provider: 'consider' }]) {
    assert.equal(consider.detect(bad), null, `claimed ${JSON.stringify(bad)}`);
  }
  assert.deepEqual(considerQuery({ title: 'backend', roles: 'software-engineer', functions: ['Engineering'], locations: ['Europe', 'Kosovo'], remote: true, posted_days: 14 }),
    { titlePrefix: 'backend', jobTypes: ['software-engineer'], jobFunctions: ['Engineering'], locations: ['Europe', 'Kosovo'], remoteOnly: true, postedSince: 'P14D' });
  assert.deepEqual(considerQuery({ remote: 'hybrid-or-remote' }), { hybridOrRemoteOnly: true });
  for (const bad of [{}, { remote: false }, { posted_days: 1.5 }, { remote: 'no' }, { region: ['Europe'] }, { locations: ['x'.repeat(81)] }, [], null]) {
    assert.throws(() => considerQuery(bad), /^Error: consider: /, `accepted ${JSON.stringify(bad)}`);
  }
});

await test('consider: the page\'s cookie, token and board go back with each search; pages follow the cursor to max_pages; no redirects', async () => {
  const ctx = considerCtx(({ meta, query }) => {
    if (query.locations?.[0] === 'Kosovo') return { jobs: [considerRow({ jobId: '1' }), considerRow({ jobId: 'k', title: 'Only in Kosovo' })], total: 2, meta: { size: 100 }, errors: [] };
    const page = meta.sequence ? Number(meta.sequence.slice(1)) : 1;
    return { jobs: [considerRow({ jobId: String(page), title: `Engineer ${page}` })], total: 500, meta: { size: 100, sequence: `p${page + 1}` }, errors: [] };
  });
  const entry = { ...CONSIDER, max_pages: 2, queries: [{ remote: true, functions: ['Engineering'] }, { locations: ['Kosovo'] }] };
  const warned = []; const warn = console.warn; console.warn = (m) => warned.push(String(m));
  let jobs;
  try { jobs = await providers.get('consider').fetch(entry, ctx); } finally { console.warn = warn; }
  assert.equal(ctx.calls[0].url, 'https://jobs.acme-vc.example/jobs');
  const searches = ctx.calls.slice(1);
  assert.equal(searches.length, 3); // two pages of the first query, one of the second
  for (const c of [ctx.calls[0], ...searches]) assert.equal(c.opts.redirect, 'error');
  for (const c of searches) {
    assert.equal(c.url, 'https://jobs.acme-vc.example/api-boards/search-jobs'); assert.equal(c.opts.method, 'POST');
    assert.equal(c.opts.headers.cookie, 'session=abc; session.sig=def'); assert.equal(c.opts.headers['x-csrf-token'], 'ZdvKhFNh-CPP1UGg4J2U');
    assert.deepEqual(c.body.board, { id: 'acme-vc', isParent: true });
  }
  assert.deepEqual(searches.map((c) => c.body.meta), [{ size: 100 }, { size: 100, sequence: 'p2' }, { size: 100 }]);
  assert.deepEqual(jobs.map((j) => j.title), ['Engineer 1', 'Engineer 2', 'Only in Kosovo']); // jobId 1 came back twice, once
  assert.equal(warned.length, 1); assert.match(warned[0], /matches 500, read the first 200/);
  const probe = considerCtx(() => ({ jobs: [considerRow({})], total: 500, meta: { sequence: 'p2' }, errors: [] }));
  await providers.get('consider').fetch(entry, { ...probe, maxPages: 1 }); assert.equal(probe.calls.length, 2);
});

await test('consider: rows link to the employer\'s posting; a search without a job list, a page that is not a board, a bad entry all say so', async () => {
  const { considerJobs, parseConsiderPage } = await import('./providers/consider.mjs');
  assert.deepEqual(considerJobs([
    considerRow({ remote: true, locations: ['', 'Berlin', 'Berlin, Germany', 'Kosovo'], salary: { minValue: 90000, maxValue: 120000, period: { value: 'year' }, currency: { value: 'eur' } } }),
    considerRow({ jobId: '2', url: 'https://jobs.ashbyhq.com/acme/9f3c/application', salary: { minValue: 50, maxValue: 70, period: { value: 'hour' }, currency: { value: 'USD' } }, timeStamp: 'soon' }),
    considerRow({ jobId: '3', url: 'javascript:alert(1)', applyUrl: 'http://acme.example/3' }),
    considerRow({ jobId: '4', title: '' }), null, 'row',
  ]), [
    { title: 'Backend Engineer', url: 'https://job-boards.greenhouse.io/acme/jobs/1', company: 'Acme', location: 'Remote: Berlin, Germany; Kosovo', id: 'acme/1', postedAt: Date.parse('2026-11-12T10:00:00Z'), salary: { min: 90000, max: 120000, currency: 'EUR' } },
    { title: 'Backend Engineer', url: 'https://jobs.ashbyhq.com/acme/9f3c', company: 'Acme', location: 'Kosovo', id: 'acme/2' },
  ]);
  assert.throws(() => parseConsiderPage('<html>Just a moment…</html>'), /no serverInitialData/);
  assert.throws(() => parseConsiderPage('<script>serverInitialData = {"board":{"id":"acme-vc"}}</script>'), /no board id or no CSRF token/);
  const consider = providers.get('consider');
  await assert.rejects(() => consider.fetch(CONSIDER, considerCtx(() => ({ errors: [{ code: 'BOARDS_JOBS_ERROR' }] }))), /no job list \(BOARDS_JOBS_ERROR\)/);
  const untouched = considerCtx(() => ({ jobs: [] }));
  await assert.rejects(() => consider.fetch({ ...CONSIDER, careers_url: 'http://jobs.acme-vc.example/jobs' }, untouched), /careers_url must be the board's https address/);
  await assert.rejects(() => consider.fetch({ ...CONSIDER, queries: [{ nope: 1 }] }, untouched), /unknown query key "nope"/);
  assert.equal(untouched.calls.length, 0, 'a bad entry must not reach the network');
  assert.deepEqual(await consider.fetch(CONSIDER, considerCtx(() => ({ jobs: [], total: 0, meta: {}, errors: [] }))), []);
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
    { title: 'DevOps Engineer', company: 'Exampleco Albania', location: 'Albania', url: 'https://www.talenta.jobs/companies/exampleco-albania/devops-engineer-Ab3dEf9i' },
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

await test('fetch-jd: a Zoho Recruit posting page gives its description, not the page chrome', () => {
  const r = extractJobText(`<html><head><title>Acme - Backend</title></head><body>${'<div>menu</div>'.repeat(5)}${zohoPage({ Posting_Title: 'Backend', City: 'Prishtine', Country: 'Kosovo', Job_Type: 'Full time', Job_Description: '<p>' + 'Build the API in Java. '.repeat(20) + '</p>' })}</body></html>`);
  assert.equal(r.method, 'zohorecruit');
  assert.match(r.text, /^Backend · Prishtine, Kosovo · Full time\n\nBuild the API in Java\./);
});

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
  assert.match(md, /\| 1 \| \[A \\\| B\]\(https:\/\/x\/1\) \| X \| — \| — \| — \| 2026-11-05 \| \*\*new\*\* \|/);
  assert.match(md, /\| 2 \| .* \| gone since 2026-11-04 \|/);
  assert.match(md, /\| 3 \| \[By hand\]\(https:\/\/z\/3\) \| Z \| Remote \| — \| — \| — \| 2026-11-05 \| — \| manual \|/);
  assert.match(md, /\| Remotive \| ok \| 2 \| 9 \| title 6 \|/);
});

await test('fetch-jd reports what a JobPosting states about itself, for add-job.mjs', () => {
  const ld = JSON.stringify({ '@type': 'JobPosting', title: 'Developer C# / .NET', hiringOrganization: { name: 'Vexcash AG' }, jobLocation: { address: { addressLocality: 'Berlin' } }, description: '<p>' + 'You will maintain .NET services. '.repeat(12) + '</p>' });
  const r = extractJobText(`<html><head><title>Job | JOIN</title><script type="application/ld+json">${ld}</script></head><body></body></html>`);
  assert.deepEqual(r.posting, { title: 'Developer C# / .NET', company: 'Vexcash AG', location: 'Berlin' });
  assert.equal(extractJobText('<html><body><main>' + 'plain page. '.repeat(60) + '</main></body></html>').posting, undefined);
});

// ───────────────────────── eligibility: can it be applied for from home ─────────────────────────
const { makeEligibility, resolveHome, placesIn, dropSet } = await import('./lib/eligibility.mjs');
const { titleMatches } = await import('./lib/filter.mjs');
const { pastedRecord } = await import('./fetch-jd.mjs');
const KOSOVO = { candidate: { location: 'Prishtinë, Kosovo' } };

await test('eligibility: the home country comes from candidate.location; no location, no classifier', () => {
  const home = resolveHome(KOSOVO);
  assert.equal(home.code, 'XK'); assert.equal(home.inEU, false);
  assert.ok(home.terms.includes('prishtina') && home.terms.includes('kosova'));
  assert.equal(resolveHome({ candidate: { location: 'Lisbon, Portugal' } }).inEU, true);
  assert.equal(makeEligibility({}), null);
  assert.deepEqual([...dropSet({})], ['restricted']);
  assert.deepEqual([...dropSet({ eligibility: { drop: ['restricted', 'relocate', 'nonsense'] } })], ['restricted', 'relocate']);
});

await test('eligibility: places are read longest name first, and ISO codes only as upper-case words', () => {
  assert.deepEqual(placesIn('LATAM, Europe, the U.S., South Korea').map((p) => p.name), ['latam', 'europe', 'United States', 'South Korea']);
  assert.deepEqual(placesIn('Lisbon, PT', { codes: true }).map((p) => p.code), ['PT', 'PT']);
  assert.deepEqual(placesIn('a team of developers in it', { codes: true }), []);
});

await test('eligibility: the location decides between home, open, unclear, relocate and restricted', () => {
  const c = makeEligibility(KOSOVO);
  const v = (location, extra = {}, entry = {}) => c({ title: 'Backend Engineer', location, description: '', ...extra }, entry).verdict;
  assert.equal(v('Prishtina, Kosovo'), 'home-onsite');
  assert.equal(v('Kosovo or Albania'), 'unclear');   // the Talenta board default names no place
  assert.equal(v('Portugal · Albania · Greece · Kosovo · Remote'), 'home-remote');
  assert.equal(v('Anywhere in the World'), 'open');
  assert.equal(v('Europe, LATAM, APAC, the U.S., Canada'), 'open');
  assert.equal(v('Time zone: CET (+/- 3 hours)'), 'open');
  assert.equal(v('', {}, { remote_board: true }), 'unclear');
  assert.equal(v('Homeoffice, Remote'), 'unclear');
  assert.equal(v('Homeoffice, Remote', {}, { remote_scope: 'Germany' }), 'restricted');
  assert.equal(v('Germany', {}, { remote_board: true }), 'restricted');
  assert.equal(v('Remote, EU'), 'restricted');   // Europe includes Kosovo, the European Union does not
  assert.equal(v('USA', {}, { remote_board: true }), 'restricted');
  assert.equal(v('Lisbon, PT'), 'relocate');
  assert.equal(v('Berlin'), 'relocate');
  assert.equal(v('Albania'), 'relocate');
  // the same EU-wide posting is open to a candidate who lives in the EU
  assert.equal(makeEligibility({ candidate: { location: 'Lisbon, Portugal' } })({ title: 'x', location: 'Remote, EU', description: '' }).verdict, 'open');
});

await test('eligibility: the title can narrow or widen what the location field says', () => {
  const c = makeEligibility(KOSOVO);
  assert.equal(c({ title: 'Senior AI Engineer - EU', location: 'Anywhere in the World', description: '' }).verdict, 'restricted');
  assert.equal(c({ title: 'DevOps Engineer (Remote Eligible in Bulgaria)', location: 'Anywhere in the World', description: '' }).verdict, 'restricted');
  assert.equal(c({ title: 'AI Infrastructure Engineer - Remote EMEA', location: 'Ukraine · Spain · Remote', description: '' }).verdict, 'open');
  assert.equal(c({ title: 'Senior Backend Engineer Prishtina', location: 'Kosovo or Albania', description: '' }).verdict, 'home-onsite');
});

await test('eligibility: a requirement in the text counts only when it names a place that leaves home out', () => {
  const c = makeEligibility(KOSOVO);
  const r = (description, location = 'Worldwide') => c({ title: 'Software Engineer', location, description });
  assert.equal(r('Great team. Must be legally authorized to work in the US. Benefits.').verdict, 'restricted');
  assert.match(r('Great team. Must be legally authorized to work in the US.').why, /authorized to work in the US/);
  assert.equal(r('You must be based in the EU or the UK.').verdict, 'restricted');
  assert.equal(r('REMOTE: United States, Canada, or South America ONLY').verdict, 'restricted');
  assert.equal(r('US-based candidates only, please.').verdict, 'restricted');
  assert.equal(r('You must be based in Europe and overlap with CET.').verdict, 'open');
  assert.equal(r('You must be authorized to work in your country of residence.').verdict, 'open');
  assert.equal(r('Our customers are based in the US and Germany.').verdict, 'open');   // about customers, not applicants
  assert.equal(c({ title: 'Software Engineer', location: '', description: 'We hire globally: work from anywhere.' }, { remote_board: true }).verdict, 'open');
  // a posting in Kosovo is not judged on what it says about other offices
  assert.equal(r('Applicants for the Austin office must be authorized to work in the US.', 'Prishtina, Kosovo').verdict, 'home-onsite');
});

await test('eligibility: contractor and sponsorship are read from the text as flags', () => {
  const c = makeEligibility(KOSOVO);
  assert.deepEqual(c({ title: 'x', location: 'Worldwide', description: 'Type: full-time contractor, paid monthly.' }).flags, ['contractor']);
  assert.deepEqual(c({ title: 'x', location: 'Berlin', description: 'We offer visa sponsorship and relocation support.' }).flags, ['sponsorship']);
  assert.deepEqual(c({ title: 'x', location: 'Berlin', description: 'We are unable to offer visa sponsorship.' }).flags, []);
  assert.deepEqual(c({ title: 'x', location: 'Berlin', description: 'A B2B SaaS company with a contract management product.' }).flags, []);
});

await test('eligibility: remote is required; Kosovo on-site is shown but not eligible', async () => {
  const c = makeEligibility(KOSOVO);
  const { makeFit } = await import('./lib/fit.mjs');
  const fit = makeFit(KOSOVO);
  assert.equal(c({ title: 'Backend Engineer', location: 'Prishtina, Kosovo', description: '' }).verdict, 'home-onsite');
  assert.equal(c({ title: 'Backend Engineer', location: 'Remote, Kosovo', description: '' }).verdict, 'home-remote');
  assert.equal(c({ title: 'Backend Engineer', location: 'Prishtina, Kosovo', description: 'Fully remote position.' }).verdict, 'home-remote');
  const onsite = fit({ title: 'Backend Engineer', location: 'Prishtina, Kosovo', description: '' });
  assert.notEqual(onsite.tag, 'eligible'); assert.notEqual(onsite.tag, 'blocked'); assert.ok(onsite.signals.includes('onsite-home'));
  assert.equal(fit({ title: 'Backend Engineer', location: 'Remote, Kosovo', description: '' }).tag, 'eligible');
  // Talenta's default location, no description: unclear, not eligible
  const talenta = { title: 'Senior Backend Engineer', location: 'Kosovo or Albania', description: '' };
  assert.equal(c(talenta).verdict, 'unclear'); assert.equal(fit(talenta).tag, 'unclear');
  assert.equal(c({ ...talenta, description: 'This is a fully remote role.' }).verdict, 'home-remote');
  assert.equal(c({ ...talenta, description: 'Work from our Prishtina office, on-site.' }).verdict, 'home-onsite');
});

await test('fit: EOR / Deel / contractor / EMEA / CET wording is likely; an open "Berlin, Remote" body is not blocked', async () => {
  const { makeFit } = await import('./lib/fit.mjs');
  const fit = makeFit(KOSOVO);
  const j = (description, location = 'Remote') => fit({ title: 'Software Engineer', location, description });
  for (const d of ['We hire through Deel as an employer of record.', 'Paid via Remote.com or Oyster.', 'Independent contractor, B2B invoice.', 'Freelance engagement, remote.',
    'Open to candidates in EMEA.', 'Europe including non-EU countries welcome.', 'Overlap with CET +/- 3 hours.']) assert.equal(j(d).tag, 'likely', d);
  const body = 'Freelance C# developer for our fintech team. You will build and maintain .NET services, work with the product team and ship weekly. No fixed office hours.';
  const berlin = j(body, 'Berlin, Remote');
  assert.notEqual(berlin.tag, 'blocked'); assert.equal(berlin.tag, 'likely');
  assert.notEqual(j('Open role. Please apply with your CV and a short note about your recent projects and experience.', 'Berlin, Remote').tag, 'blocked');
  assert.equal(j(body + ' You must be based in Germany.', 'Berlin, Remote').tag, 'blocked');
  assert.equal(j('', 'Berlin, Remote').tag, 'blocked');   // nothing to read: the location stands
});

await test('config: "no visa sponsorship" no longer excludes a posting', async () => {
  const { readFileSync } = await import('node:fs');
  const yaml = await import('js-yaml');
  const cfg = yaml.load(readFileSync(new URL('./config/profile.yml', import.meta.url), 'utf8'));
  const ex = JSON.stringify(cfg?.filters ?? cfg).toLowerCase();
  assert.ok(!ex.includes('no visa sponsorship') && !ex.includes('"no sponsorship"'));
});

await test('render: the Apply column, and the rows left out listed with the reason', () => {
  const md = renderMarkdown({
    scannedAt: '2026-11-12T05:00:00.000Z', summary: { sources: 1, newToday: 0, carried: 0, raw: 2, dropped: 0, merged: 0, seededDescriptions: 0, home: 'Kosovo', excluded: 1 },
    stats: [{ name: 'RemoteOK', status: 'ok', count: 1, raw: 2, dropped: { eligibility: 1 } }],
    jobs: [{ title: 'A', company: 'X', location: 'Worldwide', url: 'https://x/1', source: 'remoteok', apply: 'open', applyFlags: ['contractor'], seenToday: true, firstSeen: 1 }],
    excluded: [{ title: 'B', company: 'Y', location: 'Germany', url: 'https://y/2', source: 'remoteok', apply: 'restricted', applyWhy: 'remote within Germany' }],
  });
  assert.match(md, /\| 1 \| \[A\]\(https:\/\/x\/1\) \| X \| Worldwide \| — \| open \(contractor\) \|/);
  assert.match(md, /## Left out: blocked from Kosovo/);
  assert.match(md, /\| \[B\]\(https:\/\/y\/2\) \| Y \| Germany \| restricted \| remote within Germany \| remoteok \|/);
  assert.match(md, /\| RemoteOK \| ok \| 1 \| 2 \| not open from home 1 \|/);
});

await test('talenta: ".NET" and other names a slug cannot spell are put back, so the title filter finds them', async () => {
  const { parseTalentaSitemap } = await import('./providers/talenta.mjs');
  const row = (slug) => parseTalentaSitemap(`<urlset><url><loc>https://www.talenta.jobs/companies/acme/${slug}-Ab3dEf9h</loc></url></urlset>`)[0].title;
  assert.equal(row('junior-net-developer'), 'Junior .NET Developer');
  assert.equal(row('dotnet-engineer'), '.NET Engineer');
  assert.equal(row('senior-mern-developer-reactjs-nodejs'), 'Senior Mern Developer React.js Node.js');
  assert.equal(row('safety-net-coordinator'), 'Safety Net Coordinator');
  assert.ok(titleMatches(row('junior-net-developer'), ['.net']));
});

await test('remoteok: double-encoded text is turned back into the characters it spells; clean text is left alone', async () => {
  const { repairMojibake } = await import('./providers/remoteok.mjs');
  const twice = (t) => Buffer.from(t, 'utf8').toString('latin1');   // what the feed does to it
  assert.equal(repairMojibake(twice('we’ll build — fast 🚀 in Kraków')), 'we’ll build — fast 🚀 in Kraków');
  assert.equal(repairMojibake('Senior Engineer – Kraków, café'), 'Senior Engineer – Kraków, café');   // already right: untouched
  assert.equal(repairMojibake('plain ascii'), 'plain ascii');
  assert.equal(repairMojibake('caf\u00e9 \u00c2 alone'), 'caf\u00e9 \u00c2 alone');   // Latin-1 that is not a UTF-8 sequence
  assert.equal(repairMojibake(undefined), undefined);
  const jobs = await providers.get('remoteok').fetch({ name: 'RemoteOK' }, stubCtx({ 'remoteok.com': [{ legal: 'x' }, { position: twice('Ingénieur Backend'), company: 'Acme', url: 'https://remoteok.com/remote-jobs/1', location: '', description: twice('<p>You’ll own the API.</p>') }] }));
  assert.equal(jobs[0].title, 'Ingénieur Backend');
  assert.match(jobs[0].description, /You’ll own the API/);
});

await test('fetch-jd: a pasted description is stored as method "pasted"; a sweep still passes over walled sources', () => {
  const rec = pastedRecord('https://www.talenta.jobs/companies/acme/x-Ab3dEf9h', '  We need a developer.\r\n\r\n\r\n\r\n' + 'Requirements: C#, .NET, SQL. '.repeat(10));
  assert.equal(rec.method, 'pasted'); assert.equal(rec.status, 'ok'); assert.ok(!/\r|\n{3,}/.test(rec.text));
  assert.equal(pastedRecord('https://x/1', 'too short').status, 'thin');
  assert.equal(pastedRecord('https://x/1', '   '), null);
});

console.log(`\n${fail.length ? '✖' : '▸'} ${pass} passed, ${fail.length} failed\n`);
process.exit(fail.length ? 1 : 0);

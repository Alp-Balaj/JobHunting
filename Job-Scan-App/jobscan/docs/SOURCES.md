# Sources: what "remote" means on each

For the eligibility classifier (`lib/eligibility.mjs`) and for anyone reading a row. Alp is in
Kosovo (non-EU): remote is only useful when it is worldwide, a region that contains Kosovo
("Europe", "EMEA"), Kosovo itself, or contractor/B2B-friendly. Verified with `probe.mjs` on 2026-11-24.

## Boards (many employers, `job_boards:`)

| Source | Remote semantics |
|---|---|
| RemoteOK, Remotive, WeWorkRemotely, Working Nomads, Himalayas, Jobicy, NoDesk, Jobspresso, 4 Day Week | Everything is remote (`remote_board: true`). The location field is the candidate restriction ("USA", "Worldwide", "EMEA"); empty means unstated. |
| HN Who is hiring (`hnhiring`) | Employer-posted comments in the monthly thread. Only comments that say REMOTE are kept. Location is the header's own words: "REMOTE (worldwide)", "REMOTE (Europe)", "REMOTE (US)", "REMOTE (CET)". A bare "Remote" is `unclear`. Header is `Company \| Role \| Place \| ...` by convention; a posting whose header has no role column is skipped. Description is the comment text. |
| Arbeitnow | German market; a remote row naming no country is remote within Germany (`remote_scope: Germany`). |
| Landing.jobs | EU tech; relocation/contractor-friendly; location is a city or "Remote". |
| Telegrafi Jobs, Talenta | Kosovo/Albania local; location is a town or "Kosovo or Albania". Talenta rows have no description. |

## Company boards (`tracked_companies:`)

| Company (ATS) | Remote wording | Kosovo outlook |
|---|---|---|
| Canonical (Greenhouse) | "Home based - EMEA", "Home based - Worldwide", "Home based - APAC; Home based - EMEA". Employees or contractors by country. | Best volume: ~24 EMEA/worldwide engineering rows. EMEA covers Kosovo. |
| Supabase (Ashby) | "Remote, Global" | Worldwide, contractor-friendly. ~21 rows. |
| ClickHouse (Ashby) | "EMEA", "Europe or US", "Remote (EMEA)" | Region lists include Europe; many rows are country-specific (dropped as not open). |
| n8n (Ashby) | Lists the countries it hires in; **Kosovo is named** | `home-remote` verdict. |
| LiveKit, Resend (Ashby) | "Remote", "Remote, Global/EMEA" | Open. Small boards. |
| LangChain (Ashby) | Multi-location row, one of them "Remote - Europe" | Open only for the Europe row. |
| Wikimedia Foundation (Greenhouse) | "Remote · No Office" with no country | `unclear`: read the posting; some are contractor roles. |
| Sent, Inspire11, Radix, Wasabi, Tive, Block Labs, Axelera, Pragmatike, Quinstreet, KODE Labs, Deloitte | Employers with a Kosovo/Prishtina team or Talenta cross-listing | `home-remote` where the row is in Kosovo and remote, `home-onsite` where it is not. |

## Checked and left out (location filter keeps nothing useful)

Boards that answered but kept 0-few open rows because roles are country-restricted or
non-engineering: GitLab, Grafana Labs, Zapier, PostHog, Oyster, 1Password, Replit, Vercel,
Mattermost, Mozilla, Cloudflare, Elastic, Spotify, MongoDB, SumUp, Bitpanda, Celonis, Monzo,
Contentful, Modal, Datadog, Twilio, Coinbase (all kept only `relocate` rows or nothing).
Not on a supported public endpoint (404): Deel, Remote.com, Toptal, Andela, Anthropic, Hugging Face.
Not added: Jobgether, Remote1stJobs, Arc, DailyRemote (aggregators/no documented public API);
SAWOO (Prishtina office, Personio) posts only non-developer roles.

## Contractor / worldwide boards (mission "b2b-sources", recon 2026-12-04)

Checked with `recon.mjs` and `detect-ats.mjs`. Rows are the `scan.mjs` result of 2026-12-04 (kept after the title, seniority and location filters / raw).

### Added

| Source | How | Rows | Remote / B2B wording |
|---|---|---|---|
| Arc (`providers/arc.mjs`) | `__NEXT_DATA__` JSON on the server-rendered `/remote-jobs` page (robots allows it; one page, 60 rows, no paging) | 13 / 60 | Arc's own jobs are mostly `contract` roles with hourly rates. The list has no description, so the provider builds one: "Contract role: independent contractor, freelance..." plus pay, skills and "Remote worldwide" or the country list. `requiredCountries` empty = "Remote, worldwide"; a list naming Albania/Serbia/Montenegro/Bosnia/N. Macedonia = "Remote, Europe"; else the country names + "only". Arc's own jobs hide the employer (company shown as "Arc (client)"). |
| Real Work From Anywhere (`providers/realworkfromanywhere.mjs`) | RSS `/rss.xml` (allowed), full descriptions | 13 / 138 | Employers that say they hire from anywhere. No location in the feed, so location is empty and the Apply verdict reads the description. |
| RemoteFirstJobs (`providers/remotefirstjobs.mjs`; jobscollider.com redirects here) | RSS `/feed` (allowed; `/api/` is disallowed and not used) | 8 / 100 | 100 newest of every function, mixed restrictions; no location field, description is read. |

Shared RSS reader: `providers/_rss-items.mjs`. All three are `remote_board: true` stanzas in `config/portals.yml`.

### Rejected

| Candidate | Why |
|---|---|
| justjoin.it | robots.txt disallows `/api/`; the listing data is only behind it. Not used. |
| No Fluff Jobs | The RSS is allowed but stale (newest item 2026-11-10), has no description, and its "Remote" is Poland-centric with no way to read the restriction; `/api/` is disallowed. |
| Remote Rocketship | Aggregator of other boards (one source per provider rule); 20 rows per page with paging not available without its client API. |
| Remote.co | HTTP 403 to the scanner (bot protection). Not bypassed. |
| EU Remote Jobs | The WP Job Manager feed answers 401 "Not available". |
| Europe Remotely | HTTP 403. |
| JustRemote | No feed or JSON; server-rendered but 11 links on the front page and no listing route worth the fragility. |
| Dynamite Jobs, Pangian, Remote Index, Web3.career, Wellfound, Remote.com/jobs | JS-rendered with no public feed/API (Wellfound also forbids scraping paths). |
| CryptocurrencyJobs | RSS exists (47 items) but descriptions are one line and the location lives only in the title; mostly non-developer roles. Left for later. |
| Jobgether, remoteleaf | Aggregators, HTML-only and fragile (remoteleaf `/api` disallowed). |
| Himalayas variants, Remotive variants | Already scanned. |
| Kosovajob | Client-rendered, no feed or API found. |
| Duapune (AL), Joberty (RS) | Duapune sits behind Cloudflare Turnstile; Joberty is client-rendered with no API. Not bypassed. |
| helloworld.rs (RS), infostud (RS) | Serbian-language local listings (feed has ~15 entries, mostly on-site); no remote/B2B filter worth a provider. |
| workatastartup.com (YC), jobs.eu.com | 406 / fetch failed. |

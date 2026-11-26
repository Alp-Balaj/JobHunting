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

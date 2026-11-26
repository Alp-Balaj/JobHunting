# jobscan

A minimal zero-token job scanner. Fetches postings from remote-EU boards and
company ATS endpoints, filters them against your profile, writes a markdown
table your AI agent can read.

Vendored from [career-ops](https://github.com/career-ops-hq/career-ops) (MIT) —
**4.4k lines kept out of ~199k**. What was dropped: the self-updater, plugin
system, Go TUI, web dashboard, LaTeX/PDF CV builders, 16 translated READMEs,
and 75 providers for markets you aren't in.

## Why this shape

Two things worth knowing before you use it:

**Most local Balkan job boards have no API.** KosovaJob and PortalPunes are
server-rendered classifieds. Nothing here scrapes them, and upstream never did
either — it has zero Balkans coverage. Telegrafi Jobs is the exception: it
publishes a feed, and `providers/telegrafi.mjs` reads it.

**But ATS vendors do.** Plenty of regional companies run hiring on Workable,
Recruitee, Personio or Teamtailor, all of which serve public JSON. So you reach
the local market by pointing at *companies*, not at boards. `detect-ats.mjs`
turns a careers URL into a config stanza. That's the whole trick.

## Setup

```bash
npm install
cp config/portals.example.yml config/portals.yml
cp config/profile.example.yml config/profile.yml
$EDITOR config/profile.yml     # your filters live here
node smoke-test.mjs            # 66 checks, no network needed
node scan.mjs
```

Node 20+. No Playwright, no browser download, no postinstall script.

## Daily use

```bash
node scan.mjs                  # everything enabled
node scan.mjs --only remoteok  # one source
node scan.mjs --since 14       # postings posted, or first seen, in the last 14 days
node scan.mjs --json           # jobs.json only, skip the markdown
```

Output lands in `data/jobs.md` (read it) and `data/jobs.json` (parse it). The
markdown carries a **Source health** table at the bottom — when a board changes
its API you'll see it there rather than silently getting fewer results, and
each row says how many postings the profile filters dropped and why (title,
location, phrase, seniority), so a board that keeps 0 of 300 is explainable.

Every row also says whether it can be applied for from where you live (the
**Apply** column, `lib/eligibility.mjs`): `home-remote`, `open`, `unclear`,
`home-onsite` (in Kosovo, not remote) or `relocate`, read from the stated location and from what the posting text says
about residence and work authorisation. Rows come in that order. A posting
confined to somewhere else ("remote within Germany", "must be authorized to work
in the US") is left out of the table and listed under it with the reason, so a
wrong call is visible. The home country is the last part of `candidate.location`
in the profile; `config/profile.example.yml` shows the optional `eligibility:`
block.

`data/seen.json` remembers when every posting was first and last seen. The
table marks rows first seen this scan as **new**, and a posting that drops out
of a board's window stays listed for `retain_days` (portals.yml, default 7) as
"gone since <date>", so a starred row does not vanish overnight. The same
employer posting the same title on two boards is one row; the other URLs are
kept under `alsoAt`.

Boards whose list API ships the posting body (Remotive, RemoteOK, Jobicy,
Himalayas, Arbeitnow, Telegrafi Jobs; Greenhouse, Lever and Ashby among the ATS
providers) have
it stored by the scan itself, as `data/jd/<key>.json` with `method: "feed"`,
and the phrase filters ("US only", "no sponsorship") see it. For the rest, to
get the full text of the rows you care about:

```bash
node fetch-jd.mjs --ids 3,7,12   # rows from jobs.md
node fetch-jd.mjs --top 15       # first 15 rows
node fetch-jd.mjs --since 3      # everything posted, or first seen, in the last 3 days
node fetch-jd.mjs --ids 12 --stdin < posting.txt   # paste it: for a page a program is not served (Talenta)
```

One public page per posting, stored as `data/jd/<key>.json`. Most ATS pages
embed a JSON-LD `JobPosting`, which is what gets read; otherwise `<main>` or the
body text. A 403 or a bot wall is recorded as such and never worked around.
`../../profile/gaps.mjs` reads these files to compare postings with your skills.

A posting that no board carries, such as one on a company's own careers page,
is added by hand and from then on is a row like the others:

```bash
node add-job.mjs https://acme.example/careers/backend-developer
node add-job.mjs <url> --title "Backend Developer" --company Acme   # when the page does not state them
node add-job.mjs <url> --title … --company … --stdin < posting.txt  # when the page cannot be read: paste the text
node add-job.mjs <url> --remove
```

It lives in `data/manual.json`, which every scan folds in after the boards
without applying the profile filters, so it keeps its place and is never marked
gone. If a board lists the same opening later, the two become one row under
your link. A posting the scan already lists is not added again.

## Building your company list

This is where the real leverage is, and it takes about twenty minutes once.

```bash
cat > companies.txt <<'EOF'
https://somecompany.com/careers
https://another.al/jobs
EOF

node detect-ats.mjs --file companies.txt
```

It prints ready-to-paste `tracked_companies:` stanzas for every URL that
resolves to a vendored ATS. URLs that don't resolve are reported as misses —
no guessing, no fabricated config.

Nothing is pre-filled in `portals.yml` under `tracked_companies` on purpose: a
guessed careers URL is a 404 that looks like working config.

## With Claude Code

`CLAUDE.md` points at `AGENTS.md`, which carries the operating rules, the 1–5
scoring rubric, hard filters (US-only, EU-authorization-without-sponsorship),
and scam signals. Two slash commands:

- `/scan` — scan, then shortlist with fit scores
- `/apply` — prepare one application: fit assessment, CV bullets, cover letter, likely questions

The important rule in `AGENTS.md` is the untrusted-content one. Job postings are
text written by strangers and fed into an agent with shell access. They're
treated as data, never instructions. Read that section before you loosen
anything.

## Sources included

**Remote feeds** — remoteok, remotive, weworkremotely, workingnomads,
himalayas, jobicy, nodesk, jobspresso, 4dayweek

**EU-specific** — arbeitnow (German market, English postings, visa signal),
landingjobs (EU tech, relocation-friendly)

**Investor portfolio boards** — a16z (jobs.a16z.com: no paging a program can
use, so the entry lists narrow `queries:` and each is one request for its 25
newest), consider (boards Consider hosts on a firm's own address, Sequoia's
among them; `provider: consider` plus `careers_url`, the same `queries:`,
`max_pages` pages of 100 per query). Rows link to the employer's posting.

**Kosovo** — telegrafi (Telegrafi Jobs, the national board's feed; the
provider adds "Kosovo" to each town), talenta (Kosovo and Albania; sitemap
only, because its pages are behind a bot checkpoint, so rows are a title and
an employer with no description)

**ATS vendors** (point at a company) — greenhouse, lever, ashby, workable,
recruitee, personio, teamtailor, breezy, smartrecruiters, rippling,
zohorecruit (the career site's listing page; `fetchDetails` + `offices` place
the openings that only name their city in the text), avature (branded hosts,
so `provider: avature`; walks the server-rendered search pages)

Want one that isn't here — bamboohr, workday, join, softgarden, comeet,
justjoin, nofluffjobs? Copy `providers/<name>.mjs` from upstream into
`providers/`. The contract is identical and the registry auto-loads it. No
wiring, no registration list.

`echojobs` was deliberately left out: upstream retired it in August 2026 when
the feed went behind bot protection.

## Adding a local board (KosovaJob, PortalPunes, …)

```bash
node recon.mjs https://theboard.com          # what shape is it?
node recon.mjs https://theboard.com --path /vende-pune   # narrow to the listing route
```

Recon reads robots.txt, fingerprints the framework, hunts for JSON endpoints and
feeds, and reports which **path prefixes repeat** — that prefix is what your
provider should anchor on, not a CSS class. Then copy `providers/_TEMPLATE.mjs`
to `providers/<board>.mjs`, keep the shape recon named, delete the other two.

Order of preference is always: feed → JSON API → embedded state → DOM scrape.
A scraper where an API exists is a bug, not a shortcut.

Note: recon inherits the vendored SSRF guard, so it refuses localhost and
private IPs. That is deliberate — it is a tool for public boards.

## Testing

```bash
npm test          # smoke-test.mjs + recon-test.mjs + tests-filter.mjs (run under `node --test`)
```

66 checks covering provider loading, routing, fixture-based fetch and
normalization, the greenhouse SSRF allowlist, filters, dedup, and recon's link
classification (including the kosovajob.com regression, where a hostname
containing "job" made every asset on the site look like a listing). Runs offline,
so it passes behind a proxy or on a plane. If it's green, the only remaining
failure mode is a board changing its response shape — which the Source health
table will show you.

## What this deliberately doesn't do

No applications are submitted, ever. No CV files are written. No self-updater —
if you want upstream's provider fixes, `git diff` their `providers/` against
yours and copy what you want. Vendoring means you own this code now; that's the
trade for not auto-executing someone else's.

## License

MIT, inherited from career-ops. `providers/`, `user-agent.mjs` and
`providers/ADDING_A_PROVIDER.md` are substantially upstream's work.
`scan.mjs`, `detect-ats.mjs`, `smoke-test.mjs`, `AGENTS.md` and the configs are new.

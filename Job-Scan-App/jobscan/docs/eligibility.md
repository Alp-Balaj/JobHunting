# Eligibility: can Alp do this job from Kosovo?

Zero-token, rule-based (`lib/fit.mjs` on top of `lib/eligibility.mjs`). Posting text is untrusted data: it is only
matched against fixed patterns, never followed.

## Fields (data/jobs.json `jobs[]`, `excluded[]`, and `data/jd/<key>.json` under `eligibility`)

| Field | Values |
|---|---|
| `eligibility` | `eligible` · `likely` · `unclear` · `blocked` |
| `eligibilityWhy` | one-line reason (also in `applyWhy`) |
| `eligibilitySignals` | `names-home`, `onsite-home`, `remote-worldwide`, `remote-region`, `remote-unstated`, `contractor`, `sponsorship`, `timezone-bound`, `clearance`, `onsite-elsewhere`, `restricted`, `config-accept`, `config-block` |
| `apply` / `applyFlags` | the finer verdict (`home-remote` `open` `unclear` `home-onsite` `relocate` `restricted`) and `contractor`/`sponsorship`, unchanged |

In `jd/<key>.json`: `eligibility: { tag, why, signals }`. `fetch-jd.mjs` re-tags with the full page text (it may move
the tag; it never drops a row). `summary.eligibility` counts the tags; `summary.excluded` counts blocked rows left out.

## Rules

- **eligible**: Kosovo/Pristina/Balkans named (location, title or text); or remote worldwide/anywhere.
- **likely**: remote across Europe/EMEA/CET; or remote, no place stated, but contractor/B2B/EOR or European hours.
- **unclear**: remote, nothing says from where.
- **blocked**: remote within another country/bloc ("US only", "UK/EU residents only", "authorized to work in …");
  on-site/hybrid elsewhere; security clearance/ITAR/US-person; hours bound to a zone outside home ±window (EST/PST/UTC-5 …).
  Hard text blockers beat "worldwide"; only a posting that names Kosovo outranks the soft ones.

## Default behaviour

Blocked rows are left out of `jobs.md`/`jobs[]` and listed under the table (`excluded[]`) with the reason; a row with an
open application stays. `node scan.mjs --show-blocked` keeps them in the table, sorted last. Order: eligible, likely,
unclear, blocked, then the `apply` verdict, newest first.

## Config (`config/profile.yml` → `eligibility:`)

```yaml
eligibility:
  home: Kosovo
  home_terms: [prishtina, kosova]
  timezone: { utc_offset: 1, window_hours: 3 }   # CET ±3h
  drop_tags: [blocked]
  accept_signals: []   # lower-case phrases that force eligible
  block_signals: []    # lower-case phrases that force blocked
```

## Why non-workable jobs slipped in before

`filters.location_include` is an allowlist of a whole region (Germany, Lisbon, "EU") and accepts anything remote; only
`restricted` rows were dropped, so on-site-elsewhere (`relocate`), clearance roles and Americas-hours roles stayed in
the table, and a Kosovo mention in the body counted for nothing.

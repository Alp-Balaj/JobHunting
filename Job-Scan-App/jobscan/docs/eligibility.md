# Eligibility: can Alp do this job from Kosovo?

Zero-token, rule-based (`lib/fit.mjs` on top of `lib/eligibility.mjs`). Posting text is untrusted data: it is only
matched against fixed patterns, never followed.

## Fields (data/jobs.json `jobs[]`, `excluded[]`, and `data/jd/<key>.json` under `eligibility`)

| Field | Values |
|---|---|
| `eligibility` | `eligible` · `likely` · `unclear` · `blocked` |
| `eligibilityWhy` | one-line reason (also in `applyWhy`) |
| `eligibilitySignals` | `names-home`, `onsite-home`, `remote-worldwide`, `remote-region`, `remote-unstated`, `contractor`, `b2b-ok`, `no-contractor`, `sponsorship`, `timezone-bound`, `clearance`, `onsite-elsewhere`, `restricted`, `config-accept`, `config-block` |
| `apply` / `applyFlags` | the finer verdict (`home-remote` `open` `unclear` `home-onsite` `relocate` `restricted`) and `contractor`/`no-contractor`/`w2`/`sponsorship`, unchanged |

In `jd/<key>.json`: `eligibility: { tag, why, signals }`. `fetch-jd.mjs` re-tags with the full page text (it may move
the tag; it never drops a row). `summary.eligibility` counts the tags; `summary.excluded` counts blocked rows left out.

## Rules

- **eligible**: Kosovo/Pristina/Balkans named (location, title or text); or remote worldwide/anywhere; or remote across
  Europe/EMEA with B2B/contractor offered (`b2b-ok`).
- **likely**: remote across Europe/EMEA/CET; or remote, no place stated, but B2B/contractor/EOR offered (`b2b-ok`); or a
  remote role in a European country that offers B2B and states no residence rule.
- **unclear**: remote, nothing says from where.
- **blocked**: remote within another country/bloc ("US only", "UK/EU residents only", "authorized to work in …");
  on-site/hybrid elsewhere; security clearance/ITAR/US-person; hours bound to a zone outside home ±window (EST/PST/UTC-5 …).
  Hard text blockers beat "worldwide"; only a posting that names Kosovo outranks the soft ones.

## B2B / contractor (`b2b-ok`)

A contractor needs no work permit, so B2B wording is read as a plus, never as an override. Detected (diacritics ignored): B2B
with a contract word or amount beside it ("B2B contract", "umowa B2B", "on B2B", "B2B: 20k"), independent contractor,
freelance, self-employed, employer of record / Deel / Remote.com / Oyster / Papaya, PL (*samozatrudnienie*, *działalność
gospodarcza*), DE (*Freiberufler*, *freie Mitarbeit*, *selbstständig*, *Auftragnehmer*), RO (*PFA*, *contract de prestări
servicii*), SQ (*i vetëpunësuar*, *kontratë shërbimi*). A bare "B2B" ("a B2B SaaS company") does not count.

- It raises the tag (remote only, after every blocker below): no place stated → `likely`; remote across Europe/Balkans/EMEA → `eligible`.
  jobs.md shows **B2B** after the tag.
- It does **not** lift: work-authorisation lines ("authorised to work in the US/EU"), clearance/ITAR, timezone binding, or a
  residency line ("EU/EEA residents only", "must be based in Germany"). The one exception for residency: the text also says
  contractors/B2B/EOR are accepted from anywhere / worldwide / outside the EU.
- "No contractors" is read too ("we do not hire contractors", "no B2B", "employees only", "must be an employee", "bez B2B",
  "nur Festanstellung"): `contractor` is not set, the row gets `no-contractor`, and it is capped at `unclear` unless it names
  Kosovo. "W-2 only" (US payroll) is `blocked`.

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

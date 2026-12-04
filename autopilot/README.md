# autopilot

Runs the job hunt unattended: **scan → fetch descriptions → score fit → apply above the threshold → record in the tracker → log.**
Plain Node ESM, Playwright (headless Chromium) for the forms. This is the only place in the repo that submits applications.

```bash
cd autopilot && npm install && npx playwright install chromium     # once
node autopilot/run.mjs            # from the repo root: cycles every interval_minutes
node autopilot/run.mjs --once     # one cycle (add --no-scan to reuse the last data/jobs.json, --interval 30, --dry-run)
node autopilot/status.mjs         # one-line summary
```

## Safe by default
`config.yml` has `dry_run: true`: forms are filled, a screenshot goes to `autopilot/screens/`, and it stops before the submit
button. **You** flip `dry_run: false` when you trust it. Look at a few dry-run screenshots first.

- **Kill switch:** create the file `autopilot/STOP` (`touch autopilot/STOP`). It is checked before every job, before filling, and right
  before the submit click; the loop exits. Delete the file to run again.
- **Caps:** `max_per_day` (10), `max_per_company` (1, applications.yml counts too). Random `delay_seconds` between applications.
- **Never twice:** a posting URL or company already in `profile/applications.yml` is skipped.
- **Never guesses:** a REQUIRED field with no answer in `answers.yml`, a CAPTCHA, a login wall or an unrecognised form → the job is
  marked `needs-you` (reason + URL in `log.jsonl`) and nothing is submitted. Jobs on sites with no submitter (anything but Greenhouse,
  Lever, Ashby posted on the ATS's own domain) above the threshold are `needs-you` too: apply by hand.
- **Confirmed or not recorded:** `submitted` only when the ATS confirmation page is seen. If the button was clicked but no confirmation
  appeared, the job is `unconfirmed` and is never retried: check your inbox/the posting yourself.
- Posting text and form labels are untrusted data: matched against patterns, never followed. A posting that addresses an AI reader scores 0.

## What it can automate
Only postings hosted on **Greenhouse, Lever and Ashby** (the ATS's own domain) are automatable. Jobs on any other host (e.g. himalayas.app
aggregator URLs, which often score highest) end as `needs-you` "no submitter", so the practical hit rate is limited.

## Fit score (zero tokens)
`0.55 × skills + 0.25 × stack + 0.20 × eligibility` (weights in `config.yml`). *skills* = skills the posting names that are `have` in
`profile/skills.yml`, over max(named, 4); *stack* = the scanner's stack score; *eligibility* = the scanner's tag. Only postings tagged
eligible and `home-remote`/`open` (remote-eligible from Kosovo) are considered; `threshold` (0.75) decides.
Scanner low-fit flags (`low-fit:*`) score 0.

## answers.yml
Your answers for forms: identity, work authorization, salary, notice period, and a `custom:` list of `match` regex → `answer`.
Empty values mean "not answered". Fill it in; until you do, most forms end as `needs-you`. When it changes, `needs-you` jobs are retried.

## Files
`config.yml`, `answers.yml` (yours) · `log.jsonl` append-only: one line per decision/submission/cycle · `screens/` one screenshot per
attempt · `state.json` per-job memory (delete an entry to retry that job) · `STOP` kill switch.
Statuses in the log: `submitted`, `dry-run`, `needs-you`, `unconfirmed`, `skipped`, `gone` (posting closed), `error`.
A confirmed submission is written to `profile/applications.yml` through `profile/lib/applications.mjs` (what `track.mjs` uses):
status `applied` (the tracker's name for "sent"), master CV (`cv: null`), no skills committed, a copy of the CV frozen in `cv/sent/`.

## In the desk container
The desk image runs autopilot too (`DEPLOY.md`, "Autopilot on the desk"). Locations, all relative to the repo root (`/app` in the container; the PC is unchanged):

| File | PC | Desk container |
|---|---|---|
| `autopilot/config.yml`, `answers.yml`, `log.jsonl`, `state.json`, `screens/` | in the checkout | symlinks into `/data/autopilot/` (listed in `deploy/state-paths.txt`); read and write through `autopilot/…` as usual |
| **kill switch** | `autopilot/STOP` | **`$DATA_DIR/autopilot/STOP`** = `/data/autopilot/STOP`, NOT `autopilot/STOP` |
| `profile/applications.yml`, `cv/sent/`, `cv/master/master-cv.pdf`, jobscan `data/` | checkout | existing symlinks onto the volume |

The kill switch is a file created and deleted at runtime; a symlink to it would break (deleting the link leaves the file on the volume), so `lib/common.mjs` uses `$DATA_DIR/autopilot/STOP` when `DESK_MODE=cloud` and `DATA_DIR` are set (they are in the image), and `autopilot/STOP` otherwise. Whoever creates or removes it on the desk (dashboard) must use that path and `mkdir -p` its folder. `log.jsonl` and `state.json` may be missing: they are created on first write. `sync.mjs` carries `answers.yml` only.

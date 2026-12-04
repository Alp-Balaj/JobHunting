# Deploying the desk and the game

Two services, one repository:

| service | what | source | writable state |
|---------|------|--------|----------------|
| **desk** | `profile/dashboard` over jobscan, profile and cv, with tectonic for the PDFs; `/mcp` for Claude Code | root `Dockerfile` | volume at `/data`: everything in `deploy/state-paths.txt` |
| **game** | brian-brennt (`Int-Prep/server.js`) | `deploy/game.Dockerfile`, selected with the service variable `RAILWAY_DOCKERFILE_PATH` | volume: progress docs and the two feeds |

Where each kind of state lives, and how it moves:

- **Code and lesson packs** (scripts, the CV preamble and template, content packs, `packs.json`): git. A push to `main` redeploys both services.
- **Pipeline state, the profile and the scan config** (scan data, `jobscan/config/portals.yml` and the scan's `config/profile.yml`, gap reports, `applications.yml`, `shortlist.json`, `companies.json`, `skills.yml`, `profile.yml`, the CV blocks in `cv/content/`, the master CV `cv/master/master-cv.pdf` (seeded from git by `seed-new`, like the blocks), application CVs, built PDFs): the desk's volume. To replace the master CV on the deployed desk, open its CVs tab → Master CV → Upload / replace (or `PUT /api/master-cv` with the PDF body); on the PC, replace `cv/master/master-cv.pdf` and run `cd profile && node sync.mjs push`. The master is served at `/pdf/master.pdf`. The desk edits `profile.yml` and the blocks (Profile tab, `/mcp`), so its copy is the real one; a block file committed to git that the volume does not have yet is copied onto it at the next start (`seed-new` in `deploy/state-paths.txt`), but a change to a file the volume already has does not travel by git. Edit those on the desk, or `sync.mjs push` them. The same holds for the scan config: once the desk has it, a source added in git reaches the desk only by `sync.mjs push` (or add it in the Sources tab). The PC exchanges it with `cd profile && node sync.mjs status|pull|push`. `status` lists what differs and writes nothing. `pull` and `push` move the files only one side changed since the last sync (`profile/.sync-base.json` remembers it); a file both sides changed stays put until `--force` says whose copy wins. An application CV deleted on one side, and unchanged on the other since the last sync, is deleted there too; nothing else is ever deleted. The PDFs frozen in `cv/sent/` travel too; commit them after a pull.
- **Feeds for the game** (`today.json`, `targets.json`): computed by `gaps.mjs --push` and `tailor.mjs`, written to the local game folder and, when `BRENNT_URL` + `BRENNT_PASSPHRASE` are set, PUT to the running game, which serves them from its volume.
- **Learning progress**: the game's volume, behind `APP_PASSPHRASE`. The desk reads which hearings are beaten from it (below); it never writes it.

## How the desk talks to the game

One secret, already in place: the desk's `BRENNT_PASSPHRASE` is the game's `APP_PASSPHRASE`. The desk logs in once per process (`POST /api/login`), gets the game's token (an HMAC of the passphrase, so changing `APP_PASSPHRASE` revokes it everywhere) and sends it as `Authorization: Bearer` on two calls:

| call | from | what |
|------|------|------|
| `PUT /api/content/today.json`, `targets.json` | `gaps.mjs --push`, tailor, track | the feeds |
| `GET /api/hearings` | the Applications and Learning tabs; `promote.mjs --progress game` | per tier: `beaten`, `beatenAt`, read-only, from the synced progress |

No new variable: `BRENNT_URL` and `BRENNT_PASSPHRASE` on the desk are enough. `BRENNT_URL` may be the game's private address (`http://web.railway.internal:<its PORT>`) to keep the call off the public internet. A browser that skipped the game's passphrase keeps its progress to itself; the desk only sees what was synced.

"Promote to have" on the desk runs `promote.mjs <id> --to have --evidence <what Alp typed> --progress game`: the same script and the same refusals as the command line, never `--skip-hearing`. `promote.mjs --progress <export.json>` still works on the PC.

In the cloud the desk refuses the two pack-authoring actions (learn, register): packs are written on the PC with `/learn`, committed and pushed.

## Request guard

Every request needs an allowed `Host` (above). Mutating requests (POST/PUT/PATCH/DELETE) with an `Origin` or `Referer` must name an allowed host; JSON routes (`/api/login`, `/api/logout`, `/api/action`, `/api/sync`, `/mcp`) must send `Content-Type: application/json`; the text/PDF uploads (`/api/tex`, `/api/file`, `/api/master-cv`) must send an `x-desk: 1` header (the page does). `sync.mjs`, `curl` and the scan workflow send no Origin and keep working. `/api/login` locks an IP out for 15 minutes after 10 wrong passphrases. `POST /api/logout` ends the session; the desk shows a Log out button when it has a passphrase.

## Claude Code on the desk (MCP)

The desk serves an MCP endpoint at `/mcp` (`profile/dashboard/mcp.mjs`: Streamable HTTP, stateless, JSON responses), so Claude Code works on the desk's own files: read postings and applications, run tailor, edit an application CV, the blocks or `profile.yml`, build and read the PDF. Writes pass the same checks as the Profile and CVs tabs, and stricter ones for a CV: an agent cannot change its `\wanted` line or make it name a skill Alp lacks that the line does not list. There is no tool that sends, marks sent, deletes, or changes a skill's state.

Tracker tools (they run the same code as the Applications tab, so history entries and validation match):

| Tool | May | May not |
|---|---|---|
| `list_applications` | read; filter by status, text, follow-up due/overdue/none, date range | write |
| `get_application` | read one application with its status history | write |
| `add_application_note` | append a dated line to the note | replace or delete the note, change anything else |
| `set_follow_up` | set a follow-up date, or dismiss it (`null`) | change status |
| `save_job` | record a posting (`idx`) or company + title (+ url) as `saved`; leaves an existing application alone | create or move one to applied |
| `track_application` | record what happened after it went out (screening … offer, rejected, ghosted, withdrawn), interview date, rejection reason | set `applied` / `sent`; move a `saved` application to a later stage or give it an interview date |
| `start_application`, `tailor_cv` | record a posting as `saved` with the master / a tailored CV | mark it applied |

Human-only, in the desk: marking an application applied/sent (which also freezes the PDF that went out), deleting or un-recording an application, replacing the note, and changing a skill's state (`promote.mjs`).

The bearer token is `MCP_TOKEN` when the service sets it, otherwise the desk `PASSPHRASE` (the fallback is kept so existing setups keep working, but the desk logs a startup warning; set `MCP_TOKEN` to a separate secret and update the Claude Code header). Once per machine:

```bash
claude mcp add --scope user --transport http desk https://vesa.up.railway.app/mcp \
  --header "Authorization: Bearer <the desk passphrase>"
```

`claude mcp list` should show `desk` connected. A desk on localhost without a passphrase serves `/mcp` with no token, and refuses requests from another site's page (Origin check).

## Run it locally first

```bash
docker compose up --build            # desk http://localhost:4100  game http://localhost:8080
PASSPHRASE=x APP_PASSPHRASE=y docker compose up --build   # your own passphrases
```

The first build downloads tectonic's packages while compiling the CV template, so the image is ready for PDFs. Scan from the desk, open the game and check that the home screen shows the backlog.

## Railway

One project, two services from the same GitHub repository.

1. Push this repository to GitHub (private). The Railway GitHub App must be allowed to see it.
2. **game**: in the existing `brian-brennt` project, the `web` service builds from this repository with the variable `RAILWAY_DOCKERFILE_PATH=deploy/game.Dockerfile` (both services share the repo root, so the game names its Dockerfile instead of a root directory). Keep the existing volume and `APP_PASSPHRASE`.

   ```bash
   railway link -p brian-brennt -e production -s web
   railway variable set RAILWAY_DOCKERFILE_PATH=deploy/game.Dockerfile -s web --skip-deploys
   railway service source connect --repo Alp-Balaj/JobHunting --branch main --service web
   ```
3. **desk**: new service from the same repository, builder Dockerfile (the root one is auto-detected). Add a volume mounted at `/data`. Variables:
   - `PASSPHRASE` – the desk login
   - `BRENNT_URL` – the game's public URL, `https://brian-brennt.up.railway.app`
   - `BRENNT_PASSPHRASE` – the game's `APP_PASSPHRASE`
   - `MCP_TOKEN` – recommended: the bearer token for `/mcp`. Unset, it falls back to `PASSPHRASE` and the desk warns at startup.
   - `DESK_ALLOWED_HOSTS` – optional: extra Host names the desk answers to, comma separated (`host` = any port, `host:port` = exact), e.g. a custom domain. `RAILWAY_PUBLIC_DOMAIN` (set by Railway) and `localhost`/`127.0.0.1`/`[::1]` on `PORT` are always allowed; any other Host gets 421. `*` turns the check off.
   - `TRUST_PROXY` – optional `1`/`0`: believe `X-Forwarded-Proto` (cookie `Secure`) and `X-Forwarded-For` (login rate limit). Defaults to on when Railway's variables are present, off otherwise.
   - `DESK_SESSION_IDLE_HOURS` (default 168) / `DESK_SESSION_MAX_DAYS` (default 30) – login session expiry, enforced on the server. Sessions live in memory: a restart logs everyone out.
   - `PORT` is set by Railway; `HOST`, `DESK_MODE=cloud`, `DATA_DIR=/data` come from the Dockerfile.
   Generate a public domain for it.

   ```bash
   railway add --service desk --repo Alp-Balaj/JobHunting --branch main \
     --variables PASSPHRASE=... --variables BRENNT_URL=https://brian-brennt.up.railway.app --variables BRENNT_PASSPHRASE=...
   railway volume add --mount-path /data -s desk
   railway domain -s desk
   ```
4. On the PC, copy `.env.example` to `.env` and fill in `DESK_URL`, `DESK_PASSPHRASE`, `BRENNT_URL`, `BRENNT_PASSPHRASE`. Then `cd profile && node sync.mjs push` once, so the desk starts from this PC's state instead of the image's.
5. Scheduled scans: `.github/workflows/scan.yml` calls the desk every morning at 05:00 UTC and fails loudly if the scan does. It needs the repo secrets `DESK_URL` and `DESK_PASSPHRASE` (`gh secret set`). `gh workflow run scan.yml` runs it now; `gh run list --workflow scan.yml` shows the history.

Live today: desk at https://vesa.up.railway.app, game at https://brian-brennt.up.railway.app, both in the Railway project `brian-brennt`.

`railway up -s desk` or `-s web` from the root deploys the working tree without a push.

Which commit the desk runs: the bottom of the sidebar (on a phone, the foot of every page), `curl $DESK_URL/api/version`, or `node sync.mjs status`, which compares it with the checkout here.

## Autopilot on the desk

The desk image also carries `autopilot/` (its npm deps) and Playwright's Chromium with system libraries, in `/ms-playwright` (outside `/app` and `/data`). The image grows by roughly 600 MB. Autopilot's state lives on the volume, listed in `deploy/state-paths.txt`: `autopilot/config.yml`, `answers.yml` (seeded from the image on first start), `log.jsonl`, `state.json`, `screens/`. The kill switch is `/data/autopilot/STOP` (see `autopilot/README.md`). Confirmed submissions are written to `profile/applications.yml` and `cv/sent/`, which are symlinks onto the volume too. `sync.mjs` moves `answers.yml` but never the config, log, state or screens (`local` in state-paths.txt).

- `dry_run: true` stays the default in `config.yml`: it fills forms and stops before submit. Flip it only on the desk's copy, after reading a few screenshots.
- Chromium needs memory: plan for at least 1 GB RAM for the desk service (2 GB is comfortable); check the service's memory graph on the first dry run and raise the Railway plan if it restarts (OOM).

To deploy:
1. Review and merge this branch to `main`; push (Railway rebuilds the desk; the first build is long because of Chromium).
2. In Railway, check the desk's memory limit/plan (above).
3. After the deploy, check the desk's logs show `desk: state on /data`.
4. Fill in `autopilot/answers.yml` on the PC and `cd profile && node sync.mjs push` (it carries answers.yml, not the config).
5. Run a dry run in the container: `railway ssh -s desk -- node autopilot/run.mjs --once --dry-run`, then look at `/data/autopilot/screens/` and `node autopilot/status.mjs`.
6. Only then, if wanted, set `dry_run: false` in `/data/autopilot/config.yml`.

## Keep it on the PC instead

`cd profile && npm run web` is the desk on `http://127.0.0.1:4100`, no login. To reach it from a phone set `HOST=0.0.0.0` and a `PASSPHRASE` (it refuses to listen beyond localhost without one) and use Tailscale or `cloudflared tunnel --url http://127.0.0.1:4100`. Nothing else changes: the local game folder gets the feeds as files.

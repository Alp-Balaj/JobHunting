# Int-Prep

Daily technical practice. Started as interview preparation for one role (ISA
Consulting, Senior AI Engineer, Nov 2026); now the learning half of the
job-hunting pipeline in `../profile`: the market backlog decides what gets a
tier, the hearings decide when a skill may go on the CV.

## brian-brennt

A spaced-repetition prep game, published as a Claude artifact:
https://claude.ai/artifact/WvG8yHupQi5obCC3WZ39q6

- `brian-brennt/index.html` and `brian-brennt/app.js` — the game (plain HTML/CSS/JS, no build step).
- `brian-brennt/content/*.json` — content packs: lessons, recall cards, explain prompts, scenarios and hearing (boss) questions per tier. Schema in `content/SCHEMA.md`; validate with `node content/validate.js <pack.json>`.
- `brian-brennt/content/packs.json` — the pack manifest and tier order. `../profile/learn.mjs --register` appends gap packs (`gap-<skill>.json`, one tier per skill id) here. Without it the game falls back to the list compiled into `app.js`.
- `brian-brennt/content/today.json` — written by `../profile/gaps.mjs --push`: the skills the last job scan asked for most that are not on the CV. The home screen shows them with a Drill button for every one that has a tier.

### Modes

- **Sprint**: a countdown to an interview date; new-item quota tapers over 14 days and review intervals are capped so everything resurfaces before the date. This is what the ISA plan used.
- **Rolling**: no date (or the date has passed). The docket shows the streak and what the market wants, a fixed number of new items a day (Settings), and reviews planned over a 30-day horizon. The game switches to rolling automatically when the interview date is in the past; Settings can force either.
- **Export progress** (Settings) downloads a JSON with every tier's hearing state. `../profile/promote.mjs --progress <file>` reads it before letting a skill onto the CV.
- `brian-brennt/content/cv-*.json` — the "Your CV, line by line" tier (`cv`): every technology and claim on the CV, so any line an interviewer picks can be defended.
- `brian-brennt/content/stories.json`, `quests.json` — story prompts and the 14-day schedule.
- `brian-brennt/test-local.html` — headless smoke test. Serve the folder (`python3 -m http.server 8765`) and open it in Chromium headless with `--enable-logging=stderr` to see `[TEST]` lines.

Progress is stored in the artifact's database and in the browser; nothing in this repo holds personal progress or stories.

### Railway

Also hosted on Railway (project `brian-brennt`, service `web`): https://brian-brennt.up.railway.app. The service builds from the JobHunting monorepo with `deploy/game.Dockerfile` (service variable `RAILWAY_DOCKERFILE_PATH`); pushes to `main` deploy automatically. The whole layout is in the repo root's `DEPLOY.md`.

- `server.js` serves `brian-brennt/` (no dependencies, `npm start`). It wraps `index.html` in a document skeleton, since the artifact runtime normally adds one.
- `PUT /api/content/today.json` and `/api/content/targets.json` (with the sync token) store the pipeline's feeds in `DATA_DIR`; `content/today.json` and `content/targets.json` are then served from there instead of this folder. `profile/gaps.mjs --push` and `tailor.mjs` send them when `BRENNT_URL` and `BRENNT_PASSPHRASE` are set.
- With `APP_PASSPHRASE` set, it injects `brian-brennt/sync.js` — a stand-in for the artifact's `db` and `user` capabilities — and stores docs as JSON files in `DATA_DIR` (a Railway volume at `/data`). The app asks for the passphrase once per browser; without it, progress stays in that browser.
- Installable as a PWA (add to home screen): server.js adds the manifest, icons and service-worker registration to the page head. `brian-brennt/sw.js` is network-first with an offline fallback and never caches `/api`. Icons in `brian-brennt/icons/` (SVG sources plus rendered PNGs).
- Run locally: `APP_PASSPHRASE=dev npm start` (data goes to `./data/`).

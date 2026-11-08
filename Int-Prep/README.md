# Int-Prep

The learning half of the job-hunting pipeline in `../profile`. You open the game and learn: a topic your
applications commit you to, one the market keeps asking for, or anything in the Library you want to try.
Every topic ends in a hearing. The desk reads beaten hearings before a skill goes on the CV.

## brian-brennt

A spaced-repetition learning game, hosted on Railway: https://brian-brennt.up.railway.app

### How it plays

- **Library**: every topic the game can teach, in sections.
  - **For your applications**: skills an application CV lists before you have them. These are always on.
  - **Learning now**: topics you started.
  - **What the market asks**: from the last scan.
  - **Your CV, line by line**.
  - **Everything else**.
  - **Not here yet**: skills that are asked for but have no pack.
  - Press **Start** on any topic to learn it right away. Its page lists its lessons and hearing. **Stop learning** takes a topic you chose out of the docket and keeps its progress.
- **Today**: the docket (due reviews, one scenario, one story, new material), the topics on the go, "Before the interview" and what the market wants.
  - New material comes only from topics that are on. Committed topics come up twice as often as chosen ones.
  - With no topic on, Today asks what you want to learn.
- **A topic**: lessons unlock in order. Each lesson opens with a primer, then cards (multiple choice, true/false, cloze), scenarios and questions to answer out loud.
  - A card is *stable* once you get it right on two different days.
  - At 80% stable the **hearing** unlocks: questions answered out loud against a timer, then scored on a rubric. Pass at 70%; a fail locks the hearing for 24 hours.
- **Pace**: when an open application has an interview date (set on the desk), the game sprints toward the nearest one: review intervals are capped so every card comes back before it, and Today counts down. Otherwise it is rolling practice, with intervals up to 45 days. Settings can force rolling, and set new items per day.
- **Stories**: your STAR stories, written once and drilled out loud. **Trends**: accuracy and speed per topic.

### Files

- `brian-brennt/index.html`, `brian-brennt/app.js`: the game. Plain HTML/CSS/JS, no build step.
- `brian-brennt/content/packs.json`: the one list of what the game teaches. `packs` lists the files and `tiers` sets the topic order inside a Library section. `../profile/learn.mjs --register` appends to it.
- `brian-brennt/content/packs/<tier>.json` (or `<tier>.<part>.json` for a topic split across files): one content pack each.
  - A pack holds lessons, cards, explain prompts, scenarios and hearing questions.
  - The schema is in `content/SCHEMA.md`. Check a pack with `node content/validate.js content/packs/<file>.json`.
  - A skill's pack is named after its id in `profile/skills.yml` (`packs/kubernetes.json`). `/learn <id>` writes one; that is the only step that needs an LLM.
- `brian-brennt/content/stories.json`: story prompts and the rubric.
- Feeds, sent by the desk:
  - `content/today.json` is the market backlog, from `profile/gaps.mjs --push`.
  - `content/targets.json` holds open applications, their committed skills and interview dates, from `tailor.mjs` and `track.mjs`.
  - In this repo neither file exists, so a local game shows no applications.
- `brian-brennt/test-local.html`: a headless smoke test. It loads the game in an iframe, starts a topic, answers about 25 items, and checks each tab.
  - Serve the folder on a throwaway port (`python3 -m http.server 8765`).
  - Then run `chromium --headless=new --enable-logging=stderr --dump-dom http://localhost:8765/test-local.html` and read the `[TEST]` lines. It clears that origin's localStorage.

Progress lives in the browser and, on Railway, in the game's volume. Nothing in this repo holds personal progress or stories.

### Railway

The project is `brian-brennt`, service `web`. The service builds from this monorepo with `deploy/game.Dockerfile` (service variable `RAILWAY_DOCKERFILE_PATH`), and pushes to `main` deploy automatically. The whole layout is in the repo root's `DEPLOY.md`.

- **Serving the game:** `server.js` serves `brian-brennt/` and has no dependencies (`npm start`). It wraps `index.html` in a document skeleton.
- **The feeds:** `PUT /api/content/today.json` and `PUT /api/content/targets.json` (with the sync token) store the desk's feeds in `DATA_DIR`. The game then serves them from there.
- **The desk reads hearings:** `GET /api/hearings` (with the token) returns which topics' hearings are beaten. The desk's **Promote to have** reads it, through `profile/promote.mjs --progress game`.
- **Sync:** with `APP_PASSPHRASE` set, the page gets `brian-brennt/sync.js`, which keeps progress as JSON files in `DATA_DIR` (a volume at `/data`). The app asks for the passphrase once per browser; without it, progress stays in that browser.
- **Install and offline:** the game installs as a PWA. `brian-brennt/sw.js` is network-first; on install it caches the shell and every pack `packs.json` lists, so the game opens offline. It never caches `/api`.
- **Run locally:** `APP_PASSPHRASE=dev npm start`. Data goes to `./data/`.

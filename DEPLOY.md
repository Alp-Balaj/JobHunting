# Deploying the desk and the game

Two services, one repository:

| service | what | source | writable state |
|---------|------|--------|----------------|
| **desk** | `profile/dashboard` over jobscan, profile and cv, with tectonic for the PDFs | root `Dockerfile` | volume at `/data`: everything in `deploy/state-paths.txt` |
| **game** | brian-brennt (`Int-Prep/server.js`) | `Int-Prep/Dockerfile`, root directory `Int-Prep` | volume: progress docs and the two feeds |

Where each kind of state lives, and how it moves:

- **Code and authored content** (scripts, experience blocks, `profile.yml`, content packs, `packs.json`): git. A push to `main` redeploys both services.
- **Pipeline state** (scan data, gap reports, `applications.yml`, `shortlist.json`, `skills.yml`, application CVs, built PDFs): the desk's volume. The PC exchanges it with `cd profile && node sync.mjs pull|push`. `pull` overwrites and never deletes; commit afterwards.
- **Feeds for the game** (`today.json`, `targets.json`): computed by `gaps.mjs --push` and `tailor.mjs`, written to the local game folder and, when `BRENNT_URL` + `BRENNT_PASSPHRASE` are set, PUT to the running game, which serves them from its volume.
- **Learning progress**: the game's volume, behind `APP_PASSPHRASE`.

In the cloud the desk refuses the two pack-authoring actions (learn, register): packs are written on the PC with `/learn`, committed and pushed.

## Run it locally first

```bash
docker compose up --build            # desk http://localhost:4100  game http://localhost:8080
PASSPHRASE=x APP_PASSPHRASE=y docker compose up --build   # your own passphrases
```

The first build downloads tectonic's packages while compiling the CV template, so the image is ready for PDFs. Scan from the desk, open the game and check that the home screen shows the backlog.

## Railway

One project, two services from the same GitHub repository.

1. Push this repository to GitHub (private).
2. **game**: in the existing `brian-brennt` project, point the `web` service at the new repository, set *Root Directory* to `Int-Prep`. It picks up `Int-Prep/Dockerfile`. Keep the existing volume and `APP_PASSPHRASE`.
3. **desk**: new service from the same repository, root directory empty (the repo root), builder Dockerfile. Add a volume mounted at `/data`. Variables:
   - `PASSPHRASE` – the desk login
   - `BRENNT_URL` – the game's public URL, `https://brian-brennt.up.railway.app`
   - `BRENNT_PASSPHRASE` – the game's `APP_PASSPHRASE`
   - `PORT` is set by Railway; `HOST`, `DESK_MODE=cloud`, `DATA_DIR=/data` come from the Dockerfile.
   Generate a public domain for it.
4. On the PC, copy `.env.example` to `.env` and fill in `DESK_URL`, `DESK_PASSPHRASE`, `BRENNT_URL`, `BRENNT_PASSPHRASE`. Then `cd profile && node sync.mjs push` once, so the desk starts from this PC's state instead of the image's.
5. Scheduled scans: a Railway cron service, or any scheduler, calling the desk:

   ```bash
   curl -s -c jar -X POST "$DESK_URL/api/login" -H 'content-type: application/json' -d "{\"passphrase\":\"$DESK_PASSPHRASE\"}"
   curl -s -b jar -X POST "$DESK_URL/api/action" -H 'content-type: application/json' -d '{"type":"scan","since":3}'
   ```

`railway up` from the root also works for the desk (`railway link` first); for the game run it from `Int-Prep/`.

## Keep it on the PC instead

`cd profile && npm run web` is the desk on `http://127.0.0.1:4100`, no login. To reach it from a phone set `HOST=0.0.0.0` and a `PASSPHRASE` (it refuses to listen beyond localhost without one) and use Tailscale or `cloudflared tunnel --url http://127.0.0.1:4100`. Nothing else changes: the local game folder gets the feeds as files.

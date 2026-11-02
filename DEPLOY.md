# Reaching the desk from anywhere

`npm run web` serves the dashboard on `http://127.0.0.1:4100`, localhost only,
no login. Two ways to reach it from a phone or another machine.

## 1. Keep it on the PC, tunnel in (today, no code changes)

The PC must be on. Nothing leaves the machine except the pages you look at.

**Tailscale** (private network, simplest):

```bash
# once, on the PC and on the phone: install Tailscale, sign in with the same account
HOST=0.0.0.0 PASSPHRASE='pick-a-long-phrase' npm run web
# then open http://<pc-tailscale-name>:4100 from any device on your tailnet
```

**Cloudflare Tunnel** (a public https URL, so set the passphrase):

```bash
cloudflared tunnel --url http://127.0.0.1:4100       # prints a trycloudflare.com URL
PASSPHRASE='pick-a-long-phrase' npm run web
```

With `PASSPHRASE` set the desk asks once per browser and keeps a cookie for 30
days. Without it, it refuses to be useful off localhost: always set it when
`HOST` is not `127.0.0.1`.

## 2. Host it on Railway next to brian-brennt (later)

Railway deploys one repository. Today this is four. The step that is yours:
make `JobHunting/` itself the repository (move the four `.git` folders out, or
turn them into submodules), then point a Railway service at it with
`deploy/Dockerfile` from this folder copied to the repo root.

What the container needs, and what the Dockerfile does:

- Node 22 for jobscan, profile and the dashboard. Present.
- A LaTeX engine for the PDFs. MiKTeX is a desktop install; the image uses
  **tectonic**, a single-binary XeLaTeX that downloads packages on first use.
  `cv/build.sh` calls `latexmk -xelatex`; the image ships a tiny `latexmk`
  shim that forwards to `tectonic`, so the script is unchanged. `pdftotext`
  and `pdfinfo` come from poppler-utils.
- Writable state on a volume: `jobscan/data`, `profile/out`,
  `profile/applications.yml`, `profile/shortlist.json`, `cv/applications`,
  `cv/out`, and brian-brennt's `content/today.json` + `targets.json`. The
  Dockerfile symlinks those paths into `/data`, so set a Railway volume at
  `/data`.
- Environment: `PORT` (Railway sets it), `HOST=0.0.0.0`, `PASSPHRASE`.

Scans then run in the cloud on a schedule (Railway cron hitting
`POST /api/action {"type":"scan"}` with the cookie, or a second service running
`node scan.mjs` on cron). brian-brennt keeps reading `today.json` and
`targets.json` as files; in the single-repo layout they live on the same volume,
so the game service mounts it read-only or the dashboard serves them.

Order of work when you get there: repo restructure → Dockerfile builds locally
(`docker build -t desk . && docker run -p 4100:4100 -e PASSPHRASE=x -v desk-data:/data desk`)
→ Railway service + volume → tunnel no longer needed.

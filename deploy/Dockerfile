# Job desk on Railway. Build context = the JobHunting folder once it is one repository
# (Job-Scan-App/, profile/, cv/, Int-Prep/ side by side). Copy this file there as ./Dockerfile.
# See profile/DEPLOY.md for the plan and the volume layout.
FROM node:22-bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates curl bash poppler-utils fontconfig fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/*

# tectonic: a single-binary XeLaTeX that fetches packages on first use.
RUN curl -fsSL https://drop-sh.fullyjustified.net | sh && mv tectonic /usr/local/bin/tectonic

# cv/build.sh calls `latexmk -xelatex -interaction=nonstopmode -halt-on-error -jobname=<n> -outdir=out <file>`.
# Forward that to tectonic without touching the script.
RUN printf '%s\n' '#!/usr/bin/env bash' 'set -e' 'out=out; job=""; file=""' \
      'for a in "$@"; do case "$a" in -outdir=*) out="${a#-outdir=}";; -jobname=*) job="${a#-jobname=}";; -*) ;; *) file="$a";; esac; done' \
      'mkdir -p "$out"; tectonic -X compile --keep-logs --outdir "$out" "$file" >/dev/null' \
      'base=$(basename "${file%.tex}"); [ -n "$job" ] && [ "$job" != "$base" ] && mv "$out/$base.pdf" "$out/$job.pdf" || true' \
      > /usr/local/bin/latexmk && chmod +x /usr/local/bin/latexmk

WORKDIR /app
COPY Job-Scan-App/jobscan/package*.json Job-Scan-App/jobscan/
COPY profile/package*.json profile/
RUN cd Job-Scan-App/jobscan && npm ci --omit=dev && cd ../../profile && npm ci --omit=dev
COPY . .

# Writable state lives on the volume at /data; the repo paths become symlinks into it.
RUN mkdir -p /data && for p in Job-Scan-App/jobscan/data profile/out cv/applications cv/out Int-Prep/brian-brennt/content/state; do \
      mkdir -p "/data/$p" && if [ -d "$p" ]; then cp -rn "$p"/. "/data/$p"/ 2>/dev/null || true; rm -rf "$p"; fi && ln -s "/data/$p" "$p"; done \
    && for f in profile/applications.yml profile/shortlist.json; do [ -f "$f" ] && cp -n "$f" "/data/$f" || true; rm -f "$f"; ln -s "/data/$f" "$f"; done
VOLUME ["/data"]

ENV HOST=0.0.0.0 PORT=4100 NODE_ENV=production
EXPOSE 4100
WORKDIR /app/profile
CMD ["node", "dashboard/server.mjs"]

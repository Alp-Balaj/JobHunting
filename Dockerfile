# The desk: profile/dashboard over jobscan, profile and cv, with a LaTeX engine for the PDFs.
# Build context is the repo root. See DEPLOY.md.
FROM node:22-bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates curl bash poppler-utils fontconfig fonts-lmodern \
    && rm -rf /var/lib/apt/lists/*

# tectonic: single-binary XeLaTeX. Pinned; packages are fetched on first use and cached in the image below.
ARG TECTONIC_VERSION=0.15.0
RUN arch="$(dpkg --print-architecture)"; case "$arch" in \
      amd64) t=x86_64-unknown-linux-musl ;; arm64) t=aarch64-unknown-linux-musl ;; \
      *) echo "unsupported arch $arch" >&2; exit 1 ;; esac; \
    curl -fsSL "https://github.com/tectonic-typesetting/tectonic/releases/download/tectonic%40${TECTONIC_VERSION}/tectonic-${TECTONIC_VERSION}-${t}.tar.gz" \
      | tar -xz -C /usr/local/bin tectonic && tectonic --version

COPY deploy/latexmk deploy/entrypoint.sh /usr/local/bin/
RUN sed -i 's/\r$//' /usr/local/bin/latexmk /usr/local/bin/entrypoint.sh && chmod +x /usr/local/bin/latexmk /usr/local/bin/entrypoint.sh

WORKDIR /app
COPY Job-Scan-App/jobscan/package*.json Job-Scan-App/jobscan/
COPY profile/package*.json profile/
COPY autopilot/package*.json autopilot/
RUN cd Job-Scan-App/jobscan && npm ci --omit=dev && cd ../../profile && npm ci --omit=dev && cd ../autopilot && npm ci --omit=dev

# Autopilot's browser: Chromium plus its system libraries, at a fixed path outside /app and /data (the volume
# must not shadow it). Uses the Playwright version autopilot/package-lock.json pins. Works on amd64 and arm64.
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
RUN cd autopilot && npx playwright install --with-deps chromium     && rm -rf /var/lib/apt/lists/* /root/.npm

COPY deploy deploy
COPY Job-Scan-App/jobscan Job-Scan-App/jobscan
COPY profile profile
COPY autopilot autopilot
COPY cv cv
# The desk reads the game's pack manifest to know which gaps already have a tier.
COPY Int-Prep/brian-brennt/content Int-Prep/brian-brennt/content
RUN sed -i 's/\r$//' cv/build.sh cv/new.sh && chmod +x cv/build.sh cv/new.sh

# Warm tectonic's package cache with a real build so the first CV in production takes seconds, not minutes.
RUN cd cv && mkdir -p /tmp/warm && latexmk -xelatex -jobname=warm -outdir=/tmp/warm applications/_template.tex && rm -rf /tmp/warm

ENV HOST=0.0.0.0 PORT=4100 NODE_ENV=production DESK_MODE=cloud DATA_DIR=/data
EXPOSE 4100
ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
CMD ["node", "profile/dashboard/server.mjs"]

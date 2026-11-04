# brian-brennt, built from the repo root (Railway: RAILWAY_DOCKERFILE_PATH=deploy/game.Dockerfile on the game service).
# Progress and the pipeline feeds live in DATA_DIR; Railway sets RAILWAY_VOLUME_MOUNT_PATH, server.js reads either.
FROM node:22-alpine
WORKDIR /app
COPY Int-Prep/server.js Int-Prep/package.json ./
COPY Int-Prep/brian-brennt brian-brennt
ENV NODE_ENV=production
EXPOSE 8080
CMD ["node", "server.js"]

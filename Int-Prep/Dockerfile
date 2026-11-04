# brian-brennt on Railway (service root directory: Int-Prep) or in docker-compose.
# Progress and the pipeline feeds live in DATA_DIR (Railway sets RAILWAY_VOLUME_MOUNT_PATH; server.js reads either).
FROM node:22-alpine
WORKDIR /app
COPY server.js package.json ./
COPY brian-brennt brian-brennt
ENV PORT=8080 NODE_ENV=production
EXPOSE 8080
CMD ["node", "server.js"]

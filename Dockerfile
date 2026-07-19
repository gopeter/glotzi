# --- Stage 1: build the web frontend ---
FROM node:22-bookworm-slim AS webbuild
WORKDIR /web
COPY web/package*.json ./
RUN npm install
COPY web/ ./
RUN npm run build

# --- Stage 2: server ---
FROM node:22-bookworm-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg ca-certificates curl \
 && rm -rf /var/lib/apt/lists/* \
 && curl -L https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux \
      -o /usr/local/bin/yt-dlp \
 && chmod +x /usr/local/bin/yt-dlp

WORKDIR /app
COPY server/package*.json ./
RUN npm install --omit=dev
COPY server/src ./src
COPY --from=webbuild /web/dist ./web

ENV WEB_DIR=/app/web \
    DATA_DIR=/data \
    PORT=8080

EXPOSE 8080
VOLUME /data
CMD ["node", "src/index.js"]

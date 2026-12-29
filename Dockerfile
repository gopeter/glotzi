# --- Stage 1: build the web frontend ---
FROM node:22-bookworm-slim AS webbuild
WORKDIR /web
COPY web/package*.json ./
RUN npm install
COPY web/ ./
RUN npm run build

# --- Stage 2: latest yt-dlp for the target platform ---
# ADD re-checks the remote file on every build. A cached `RUN curl` layer
# would keep shipping an outdated yt-dlp that YouTube no longer accepts.
FROM scratch AS ytdlp-amd64
ADD --chmod=755 https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux /yt-dlp
FROM scratch AS ytdlp-arm64
ADD --chmod=755 https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux_aarch64 /yt-dlp
FROM ytdlp-${TARGETARCH} AS ytdlp

# --- Stage 3: server ---
FROM node:22-bookworm-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg ca-certificates curl \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY server/package*.json ./
RUN npm install --omit=dev
COPY server/src ./src
COPY --from=webbuild /web/dist ./web
COPY --from=ytdlp /yt-dlp /usr/local/bin/yt-dlp

ENV WEB_DIR=/app/web \
    DATA_DIR=/data \
    PORT=8080

EXPOSE 8080
VOLUME /data
CMD ["node", "src/index.js"]

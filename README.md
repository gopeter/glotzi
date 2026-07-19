# Glotzi 📺

A safe, self-hosted YouTube client for kids: **strict whitelist only**, local profiles, offline downloads. Your home server downloads every approved video (via yt-dlp) — the app plays exclusively these local copies. No ads, no recommendations, no escape hatches.

## Why

Kids' video apps either show a huge filtered catalog you can *block* things from, or they show ads, or both. Glotzi inverts the model: nothing is visible unless a parent explicitly whitelists it — a single video, a playlist, or an entire channel. Search works only within the whitelist. Downloaded videos play fully offline (plane, pool, car).

## Architecture

This is 100% vibed coded, right before leaving for a family vacation 😄

- `server/` – Node (Fastify) + SQLite (Node built-in) + [youtubei.js](https://github.com/LuanRT/YouTube.js) for metadata sync (no API key needed) + [yt-dlp](https://github.com/yt-dlp/yt-dlp) for downloads (H.264)
- `web/` – React PWA (Vite + TypeScript): kid profiles, local full-text search (MiniSearch), player, offline downloads into OPFS/IndexedDB, PIN-protected parent area, service worker for full offline operation
- `caddy/` – reverse proxy with automatic Let's Encrypt certificate via DNS-01 challenge (Cloudflare DNS plugin)

**Access model: nothing is exposed to the internet.** At home everything stays on the LAN; on the road, devices reach the server through your VPN (e.g. WireGuard). HTTPS is still required — browsers only enable service workers and OPFS storage in secure contexts — which is why certificates are issued via DNS challenge: no open ports needed.

> ⚠️ Do **not** publish Glotzi via port forwarding or a public tunnel. Admin auth is a simple PIN, and the media endpoints would effectively re-host YouTube content publicly — legally a very different situation than private copies on your own network.

---

## Setup

### Requirements

- A Docker host on your home network (tested on a Debian VM/LXC under Proxmox; for LXC enable `nesting=1`)
- A domain managed by Cloudflare (for the DNS-01 certificate; other DNS providers work too if you swap the Caddy plugin)
- Optional, for remote sync: an existing VPN into your home network (e.g. WireGuard, possibly relayed through a VPS with a static IP)

### 1. DNS record + API token (Cloudflare)

**DNS record** (dashboard → your zone → DNS):

| Type | Name | Content | Proxy |
|---|---|---|---|
| A | `glotzi` | LAN IP of your Docker host, e.g. `192.168.1.50` | **DNS only (grey cloud!)** |

A private IP in a public zone is fine — it isn't routable from outside anyway. Proxy must be **off**.

Alternatively, create the record via the API using the same token (after creating it in the next step):

```bash
TOKEN=your-cf-api-token
ZONE=yourdomain.tld
LAN_IP=192.168.1.50

ZONE_ID=$(curl -s -H "Authorization: Bearer $TOKEN" \
  "https://api.cloudflare.com/client/v4/zones?name=$ZONE" | jq -r '.result[0].id')

curl -s -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  "https://api.cloudflare.com/client/v4/zones/$ZONE_ID/dns_records" \
  -d "{\"type\":\"A\",\"name\":\"glotzi\",\"content\":\"$LAN_IP\",\"proxied\":false,\"ttl\":300}" | jq '.success'
```

**API token** (dashboard → My Profile → API Tokens → Create Token → "Edit zone DNS" template):

- Permissions: `Zone → DNS → Edit` **and** `Zone → Zone → Read` (add the second one manually — the template only includes the first)
- Zone Resources: `Include → Specific zone → yourdomain.tld`

No account ID is needed — the token itself identifies the zone.

### 2a. Start with Docker Compose (build locally)

```bash
git clone <this repo> glotzi && cd glotzi
cp .env.example .env
nano .env        # set ADMIN_PIN, DOMAIN, CF_API_TOKEN
docker compose up -d --build
```

### 2b. Or: deploy with Portainer (prebuilt images)

A GitHub Actions workflow builds and publishes both images to GHCR on every push to `main` (`ghcr.io/<owner>/glotzi` and `ghcr.io/<owner>/glotzi-caddy`, amd64 + arm64; note the arm64 build runs under QEMU emulation and takes a while).

**One-time: make the images public.** GHCR packages are always *private* after the first push — even if the repo is public — so your server couldn't pull them without credentials. After the first successful workflow run:

1. Open your repo on GitHub → right sidebar → **Packages** (or `github.com/<user>?tab=packages`)
2. Click the `glotzi` package → **Package settings** (bottom right)
3. **Danger Zone → Change visibility → Public** and confirm
4. Repeat for `glotzi-caddy`

(Alternative if you'd rather keep them private: add ghcr.io as a registry in Portainer with your GitHub username + a personal access token with `read:packages` scope.)

In Portainer: **Stacks → Add stack → Web editor**, paste the contents of [`portainer-stack.yml`](portainer-stack.yml) (replace `YOURUSER` with your lowercase GitHub username), add `ADMIN_PIN`, `DOMAIN` and `CF_API_TOKEN` as environment variables in the stack UI, deploy. Updates: push to `main`, then re-pull the images in Portainer.

First start takes a few minutes (web build + Caddy build when building locally). Check certificate issuance:

```bash
docker logs glotzi-caddy | grep -i cert
```

Then open `https://glotzi.yourdomain.tld` on the LAN — valid padlock, app loads.

### 3. VPN for remote sync (optional)

Any setup that routes your devices into the home network works. Example topology with a VPS relay (tablet → VPS → existing WireGuard tunnel → home):

On the **VPS**: enable `net.ipv4.ip_forward=1` and add a `[Peer]` per device. On the **home side**: make sure the device subnet (e.g. `10.8.0.0/24`) is included in `AllowedIPs` so replies route back.

Device config (split tunnel — only home traffic uses the VPN):

```ini
[Interface]
PrivateKey = <device-key>
Address = 10.8.0.10/32
DNS = 1.1.1.1

[Peer]
PublicKey = <vps-pubkey>
Endpoint = <vps-ip>:51820
AllowedIPs = 192.168.1.0/24, 10.8.0.0/24   # adjust to your subnets
PersistentKeepalive = 25
```

**Amazon Fire tablet:** WireGuard isn't in the Amazon Appstore → sideload the Android APK (allow "apps from unknown sources" for the Silk browser, download from wireguard.com/install). Import the config via QR code (`qrencode -t ansiutf8 < device.conf`).

**iPad:** WireGuard from the App Store, import via QR code.

Note: the VPN is only needed for *syncing* on the road. Offline playback of downloaded videos needs no connection at all.

**Family members without VPN skills:** consider [Tailscale](https://tailscale.com) instead of plain WireGuard — same protocol underneath, but onboarding is just "install the app, tap the invite link". Invite family devices to your tailnet (or use a shared account), allow access to the Docker host, done. No configs, no key management, nothing exposed publicly.

### 4. Smoke test

1. Parent area (⚙️, PIN): paste a YouTube link → watch the status until videos are "ready".
2. Play a video (streams from your server).
3. Tap ⬇ on a card → downloads to the device.
4. **Offline test:** enable airplane mode, close the browser, reopen `https://glotzi.yourdomain.tld` → the app loads from cache and downloaded videos play.
5. **Remote test:** different network, VPN on → app loads, sync and streaming work.

---

## Usage

1. **Parent area** (⚙️, PIN): paste a video, playlist, or channel link (`watch?v=…`, `playlist?list=…`, `youtube.com/@channel`). Channels and playlists are re-checked for new videos every 6 hours.
2. **Profiles:** create kid profiles in the parent area. Each whitelist entry can be assigned to specific profiles via the toggle chips — entries without any assignment are visible to everyone. Profile selection in the kid view is intentionally open (curation, not security); the parent area is what's PIN-protected.
3. **Kid view:** pick a profile, watch, search — search runs entirely on-device.
4. **Offline:** ⬇ on a card stores the video on the device (do this on Wi-Fi). Without a connection the app automatically shows what's stored.

## Devices

- **Fire tablet:** open the HTTPS URL in Silk, add a bookmark. For the Amazon Kids profile: Capacitor APK (see roadmap).
- **iPad:** Safari → Share → "Add to Home Screen" — as a home screen web app it gets the large storage quota and its cache is protected from eviction.

## Configuration

`.env`:

| Variable | Meaning |
|---|---|
| `ADMIN_PIN` | PIN for the parent area — make it long and random |
| `DOMAIN` | e.g. `glotzi.yourdomain.tld` |
| `CF_API_TOKEN` | Cloudflare token (Zone:DNS:Edit) |

`docker-compose.yml` (`glotzi` service environment):

| Variable | Default | Meaning |
|---|---|---|
| `MAX_HEIGHT` | `1080` | Max video resolution (720 saves ~50% storage) |
| `SYNC_INTERVAL_HOURS` | `6` | Re-check interval for channels/playlists |
| `MAX_VIDEOS_PER_CHANNEL` | `10` | Channels are mirrored to their N most recent videos; older ones are pruned (server-side files deleted). Videos already downloaded to a device stay available there. |
| `MAX_VIDEOS_PER_PLAYLIST` | `20` | Playlists are mirrored to their first N entries (playlist order); the rest is pruned |

All data (DB, videos, thumbnails) lives in `./data/` — back up that folder.

## Development

```bash
# Terminal 1 – server (needs yt-dlp + ffmpeg in PATH)
cd server && npm install
DATA_DIR=../data ADMIN_PIN=1234 node src/index.js

# Terminal 2 – web with hot reload (proxies /api and /media to :8080)
cd web && npm install && npm run dev
```

Service workers and OPFS work on `localhost` without HTTPS.

## Troubleshooting

- **No certificate:** `docker logs glotzi-caddy` — usually a wrong API token or a typo in `DOMAIN`.
- **App loads but offline features are missing:** was it opened via `http://` instead of `https://`? Secure context required.
- **Downloads fail:** YouTube changed something → `docker compose build --no-cache glotzi && docker compose up -d` pulls the latest yt-dlp.
- **No connection on the road:** VPN toggle on? `AllowedIPs` includes the home subnet? Return route configured on the home side?

## Roadmap

- [ ] Capacitor APK for Fire tablets (Amazon Kids profile compatibility)
- [ ] Screen time limits / bedtime mode
- [ ] English UI (currently German)

## Disclaimer

This software is intended for **personal, private use** — e.g. curating a safe media library for your own children from content you have legitimate access to. Downloading videos may violate the YouTube Terms of Service; check the laws and terms applicable to you before using this software. Do not use Glotzi to redistribute or publicly re-host content. The authors provide this software as-is, without warranty of any kind, and accept no responsibility for how it is used.

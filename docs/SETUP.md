# Glotzi Setup Guide

Complete walkthrough from empty server to offline videos on a kid's tablet.

**Access model: nothing is exposed to the internet.** At home everything stays on the LAN; on the road, devices reach the server through your VPN. HTTPS is still required — browsers only enable service workers and OPFS storage in secure contexts — which is why certificates are issued via DNS-01 challenge: no open ports needed.

> ⚠️ Do **not** publish Glotzi via port forwarding or a public tunnel without an auth layer. Admin auth is a simple PIN, and the media endpoints would effectively re-host YouTube content publicly.

## Requirements

- A Docker host on your home network (tested on a Debian VM/LXC under Proxmox; for LXC enable `nesting=1`)
- A domain managed by Cloudflare (other DNS providers work if you swap the Caddy plugin in `caddy/Dockerfile`)
- Optional, for remote sync: a VPN into your home network (WireGuard or Tailscale)

## 1. DNS record

Cloudflare dashboard → your zone → DNS:

| Type | Name | Content | Proxy |
|---|---|---|---|
| A | `glotzi` | LAN IP of your Docker host, e.g. `192.168.1.50` | **DNS only (grey cloud!)** |

A private IP in a public zone is fine — it isn't routable from outside anyway. Proxy must be **off**.

Alternatively via API (using the token from step 2):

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

## 2. Cloudflare API token

Dashboard → My Profile → API Tokens → Create Token → "Edit zone DNS" template:

- Permissions: `Zone → DNS → Edit` **and** `Zone → Zone → Read` (add the second one manually — the template only includes the first; make sure to pick the permissions starting with "Zone", not "Account")
- Zone Resources: `Include → Specific zone → yourdomain.tld`

No account ID is needed — the token itself identifies the zone. Verify:

```bash
curl -s -H "Authorization: Bearer $TOKEN" \
  "https://api.cloudflare.com/client/v4/zones?name=yourdomain.tld" | jq '.result[].name'
```

This must print your zone name. Caddy uses this token to create the temporary `_acme-challenge` TXT records for certificate issuance and renewal (every ~60 days, automatic).

## 3a. Deploy with Docker Compose (build locally)

```bash
git clone <this repo> glotzi && cd glotzi
cp .env.example .env
nano .env        # set ADMIN_PIN, DOMAIN, CF_API_TOKEN
docker compose up -d --build
```

## 3b. Or: deploy with Portainer (prebuilt images)

A GitHub Actions workflow builds and publishes both images to GHCR on every push to `main` (`ghcr.io/<owner>/glotzi` and `ghcr.io/<owner>/glotzi-caddy`, amd64 + arm64; the arm64 build runs under QEMU emulation and takes a while).

**One-time: make the images public.** GHCR packages are always *private* after the first push — even if the repo is public. After the first successful workflow run:

1. Open your repo on GitHub → right sidebar → **Packages** (or `github.com/<user>?tab=packages`)
2. Click the `glotzi` package → **Package settings** (bottom right)
3. **Danger Zone → Change visibility → Public** and confirm
4. Repeat for `glotzi-caddy`

(Alternative: keep them private and add ghcr.io as a registry in Portainer with your GitHub username + a personal access token with `read:packages` scope.)

In Portainer: **Stacks → Add stack → Web editor**, paste the contents of [`portainer-stack.yml`](../portainer-stack.yml) (replace `YOURUSER` with your lowercase GitHub username), add `ADMIN_PIN`, `DOMAIN` and `CF_API_TOKEN` as environment variables in the stack UI, deploy. Updates: push to `main`, then re-pull the images in Portainer.

## 4. Verify certificate

First start takes a few minutes. Check issuance:

```bash
docker logs glotzi-caddy | grep -i cert
```

Then open `https://glotzi.yourdomain.tld` on the LAN — valid padlock, app loads.

## 5. VPN for remote sync (optional)

The VPN is only needed for *syncing* on the road — offline playback needs no connection at all.

**Easiest: Tailscale.** Install it on the Docker host and on each device, invite family members to your tailnet — no configs, no key management. Ideal for family members without VPN skills: install app, tap invite link, done.

**Plain WireGuard**, e.g. with a VPS relay (device → VPS → existing tunnel → home): on the VPS enable `net.ipv4.ip_forward=1` and add a `[Peer]` per device; on the home side include the device subnet (e.g. `10.8.0.0/24`) in `AllowedIPs` for the return route. Device config (split tunnel):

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

**Amazon Fire tablet:** WireGuard/Tailscale aren't in the Amazon Appstore → sideload the Android APK (allow "apps from unknown sources" for the Silk browser). Import WireGuard configs via QR code (`qrencode -t ansiutf8 < device.conf`).

**iPad:** WireGuard/Tailscale from the App Store.

## 6. Devices

- **Fire tablet:** open the HTTPS URL in Silk, add a bookmark. (Amazon Kids profile needs the Capacitor APK — see roadmap.)
- **iPad:** Safari → Share → "Add to Home Screen" — as a home screen web app it gets the large storage quota and its cache is protected from eviction.

## 7. Smoke test

1. Parent area (⚙️, PIN): create kid profiles, paste a YouTube link, watch the status until videos are "ready".
2. Assign entries to profiles via the toggle chips (no chips = visible to all).
3. Play a video (streams from your server).
4. Tap ⬇ on a card → downloads to the device.
5. **Offline test:** airplane mode, close the browser, reopen the URL → app loads from cache, downloaded videos play.
6. **Remote test:** different network, VPN on → app loads, sync and streaming work.

## Troubleshooting

- **No certificate:** `docker logs glotzi-caddy` — usually a wrong API token (`expected 1 zone, got 0` = missing `Zone:Zone:Read` or wrong zone) or a typo in `DOMAIN`.
- **App loads but offline features are missing:** opened via `http://` instead of `https://`? Secure context required.
- **UI doesn't show recent changes:** the service worker may serve a cached shell — hard reload (Ctrl+Shift+R) or DevTools → Application → Service Workers → Unregister.
- **Whitelist entry shows a ⚠ error:** the message is stored per entry; "0 Videos gefunden" usually means youtubei.js needs an update (rebuild the image).
- **Downloads fail:** YouTube changed something → yt-dlp updates itself on start and every `SYNC_INTERVAL_HOURS`, so `docker restart glotzi` usually helps. Otherwise rebuild the image: `docker compose build --no-cache glotzi && docker compose up -d`.
- **No connection on the road:** VPN toggle on? `AllowedIPs` includes the home subnet? Return route configured on the home side?

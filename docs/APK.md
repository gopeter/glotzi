# Glotzi Android APK (Fire tablet)

The APK is a thin [Capacitor](https://capacitorjs.com) shell around your hosted Glotzi instance: it opens the configured HTTPS URL in an app-owned WebView. Why bother, when Silk works?

- **Storage is owned by the app** — no browser eviction wiping downloads when the device runs low on space (the Silk problem).
- Real app icon, fullscreen, no browser UI.
- Can be made available in the **Amazon Kids profile** (Silk cannot).

The app still talks to the same server; updates to the web app arrive without rebuilding the APK. Rebuilds are only needed when the server URL changes or Capacitor itself is updated.

## Option A: build via GitHub Actions (no local Android SDK)

1. In your repo: Settings → Secrets and variables → Actions → **Variables** → add `GLOTZI_URL` = `https://glotzi.yourdomain.tld`.
2. Run the **Build Android APK** workflow (Actions tab → workflow_dispatch), or push a change under `app/`.
3. Download the `glotzi-apk` artifact from the workflow run and unzip it → `app-debug.apk`.

## Option B: build locally

Requires Android Studio (or command-line SDK) and Java 21.

```bash
cd app
npm install
GLOTZI_URL=https://glotzi.yourdomain.tld npx cap add android
GLOTZI_URL=https://glotzi.yourdomain.tld npx cap sync android
cd android && ./gradlew assembleDebug
# → android/app/build/outputs/apk/debug/app-debug.apk
```

## Install on the Fire tablet (sideload)

1. Settings → Security & Privacy → **Apps from unknown sources** → allow for Silk.
2. Open the APK download link in Silk (e.g. serve it from your LAN: `python3 -m http.server` in the APK folder, or upload it somewhere reachable) and tap the downloaded file to install.
3. Alternatively via `adb install app-debug.apk` if you have ADB set up.

## Make it available in the Amazon Kids profile

Sideloaded apps don't appear in the Kids launcher by default. Options:

- **AppStart workaround:** install a launcher app like AppStart from the Amazon Appstore, share it to the child profile via parents.amazon.com, then launch the sideloaded Glotzi from there. Works today, but Amazon occasionally breaks such workarounds.
- **Amazon Appstore submission:** free, and the clean long-term solution — the app can then be shared to child profiles officially. The APK must be signed for release (`./gradlew assembleRelease` + signing config).

## Notes

- The debug APK is fine for personal sideloading. For Appstore submission you need a signed release build.
- If the WebView shows the "Keine Verbindung" fallback page on first launch, the tablet can't reach your Glotzi URL — check Wi-Fi/VPN.
- Custom app icon: not wired up yet (Capacitor default icon). Roadmap.

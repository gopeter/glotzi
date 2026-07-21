// The APK is a thin shell around your hosted Glotzi instance.
// Set the URL via environment variable when building:
//   GLOTZI_URL=https://glotzi.yourdomain.tld npx cap sync android
// (In CI, set the GLOTZI_URL repository variable instead.)

/** @type {import('@capacitor/cli').CapacitorConfig} */
const config = {
  appId: 'app.glotzi.client',
  appName: 'Glotzi',
  webDir: 'www',
  server: {
    url: process.env.GLOTZI_URL || 'https://glotzi.example.com',
    // Everything lives on one origin; no external navigation allowed.
    allowNavigation: [],
  },
  android: {
    allowMixedContent: false,
  },
  backgroundColor: '#1e1b4b',
};

module.exports = config;

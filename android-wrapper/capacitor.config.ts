import type { CapacitorConfig } from "@capacitor/cli";

/**
 * The wrapper is a thin native shell: it loads the hosted YT Clipper web app
 * in a WebView and bridges Android share intents into the app's /share route.
 *
 * Set YT_CLIPPER_URL to wherever you deploy the web app (your PC's LAN address,
 * a VPS, etc.). The wrapper is useless without it — Android Studio is only
 * needed to build the APK.
 *
 * Example:
 *   YT_CLIPPER_URL=https://ytclipper.example.com npx cap sync android
 */
const serverUrl = process.env.YT_CLIPPER_URL ?? "https://ytclipper.example.com";

const config: CapacitorConfig = {
  appId: "ai.ytclipper.app",
  appName: "YT Clipper",
  webDir: "www",
  server: {
    url: `${serverUrl.replace(/\/+$/, "")}/`,
    androidScheme: "https",
    cleartext: serverUrl.startsWith("http://"),
  },
  android: {
    allowMixedContent: false,
  },
};

export default config;

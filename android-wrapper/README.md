# YT Clipper — Android wrapper

A thin [Capacitor](https://capacitorjs.com/) shell that makes **YT Clipper** a first-class
Android citizen:

- Appears in the Android share sheet (`ACTION_SEND` / `ACTION_SEND_MULTIPLE` for `text/plain` and
  `text/*`) — exactly like YouTube, Instagram and the other big apps.
- Also handles `ACTION_VIEW` for YouTube links (`vnd.youtube:`, `https://youtu.be/…`,
  `https://www.youtube.com/…`) so tapping a YouTube link can open YT Clipper.
- Extracts the URL from whatever YouTube shared (title + "Watch URL") and loads
  `<server>/share?url=…`, which enqueues the automatic pipeline and lands on the library screen.
- De-duplicates repeated intents (same video id → same in-flight job) so double-tapping Share
  never processes twice.

> The web app must be reachable from the phone — run it on your server and point the wrapper at
> that address. The APK is ~10 MB; no Google credentials or Hugging Face tokens are bundled.

## Build (one time)

Requirements: Node.js 20+, Android Studio (Ladybug or newer) with a recent Android SDK, a JDK 17+.

```bash
cd android-wrapper
npm install

# Point it at YOUR deployed YT Clipper instance:
export YT_CLIPPER_URL="https://your-ytclipper-host"    # e.g. https://ytclipper.example.com or http://192.168.1.50:3000 on your LAN

npx cap add android        # generates ./android (first time only)
npx cap sync android
npx cap open android       # opens Android Studio — Build → Build APK(s)
```

Or from the command line: `npx cap build android` builds the debug APK directly.

## How the share flow works

1. You tap **Share** on a YouTube video (or a YouTube Short).
2. "YT Clipper" shows up in the share sheet.
3. The wrapper receives the intent, pulls the URL out of the shared text, and opens
   `/share?url=<url>` inside the WebView — cold start **and** warm start (`onNewIntent`).
4. `/share` POSTs `{ url, auto: true }` to the web app and redirects to `/?track=<id>`.
5. The web app downloads the audio, optionally transcribes + diarizes, generates clips,
   and uploads them to your Google Drive (once you connect Drive in **Settings** — one-time,
   OAuth).

## Intent filters (already registered)

`android/app/src/main/AndroidManifest.xml` declares:

- `ACTION_SEND` + `ACTION_SEND_MULTIPLE`, category `DEFAULT`, mime `text/plain` and `text/*`
- `ACTION_VIEW`, category `BROWSABLE` + `DEFAULT`, scheme `https`, scheme `http` with hosts
  `youtube.com`, `www.youtube.com`, `m.youtube.com`, `youtu.be`, `www.youtu.be`,
  `music.youtube.com`, path prefix `/watch`, `/shorts`, `/live`, `/embed`, or path patterns for youtu.be ids
- `ACTION_VIEW`, scheme `vnd.youtube`

`MainActivity.java` extends Capacitor's `BridgeActivity` and does the intent bridging:
extracts the URL from `EXTRA_TEXT` / `EXTRA_SUBJECT` / `EXTRA_TITLE` (plus `vnd.youtube:` links) or the
VIEW data URI, handles both cold (`onCreate` → `onStart`) and warm (`onNewIntent`) starts, and
loads `<server>/share?url=…` in the WebView. The `android-changes/` folder holds reference copies
of the modified manifest / activity / styles in case `cap add android` is re-run.

If you regenerate the Android project (`cap add android` again), re-apply the manifest +
MainActivity changes from `android-changes/` in this directory — they are included here
pre-written for convenience.

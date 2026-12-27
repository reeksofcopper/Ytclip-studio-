# YT Clipper

An internal Diyo.ai project: share a YouTube link into **YT Clipper** (Android share sheet or
paste) and get MP3 clips **straight into your Google Drive** — audio download, optional
transcription + speaker diarization, automatic clip generation, and an
`YT Clipper / <Channel> / <Title>/{audio,clips,metadata,transcript}` folder layout, fully
automatic after a one-time Google authorization.

## Repository layout

- **`youtube-audio-clipping-tool/`** — the web app (Next.js 16 + PGlite/Postgres).
  See its [README](youtube-audio-clipping-tool/README.md) for setup, configuration and the
  Google Drive one-time authorization.
- **`android-wrapper/`** — a minimal Capacitor Android app that registers YT Clipper in the
  Android share sheet (`ACTION_SEND`) and as a viewer for YouTube links (`ACTION_VIEW`), and
  bridges the shared URL into the web app's `/share` pipeline. Build with Android Studio —
  see its [README](android-wrapper/README.md).

## In one line each

```bash
# web app
cd youtube-audio-clipping-tool && npm install && npm run setup:binaries && npm run dev

# android wrapper (builds an APK on your machine)
cd android-wrapper && npm install && YT_CLIPPER_URL=https://your-host npx cap add android && npx cap sync android && npx cap open android
```

Only process media you are allowed to use; respect YouTube's Terms and applicable copyright.

# YT Clipper

Share a YouTube link straight into **YT Clipper** — on your phone (share sheet) or by pasting a
link — and it downloads the audio, converts it to MP3, optionally transcribes and diarizes it,
cuts clips automatically, and uploads everything to your Google Drive
(`YT Clipper / <Channel> / <Video title> / {audio,clips,metadata,transcript}`).
Licensed for content you have the rights to process.

> YT Clipper is developed internally at Diyo.ai. It is not endorsed by YouTube, Google,
> or Hugging Face.

## Quickstart

Requirements: Node.js 20+, Python 3.10+ (only for yt-dlp / optional AI), FFmpeg.
On Debian/Ubuntu, `npm run setup:binaries` vendors FFmpeg into `vendor/bin/`, or system
binaries on `PATH` are used automatically. yt-dlp: `python3 -m pip install yt-dlp` (then either
put it on `PATH`, copy it into `vendor/bin/`, or set `YTDLP_PATH`).

```bash
npm install
npm run setup:binaries     # vendors ffmpeg/ffprobe from npm into vendor/bin/
cp .env.example .env.local # then edit values
npm run dev                # http://localhost:3000
```

No database server is required: without `DATABASE_URL` the app uses an **embedded PGlite**
database in `.data/pg/` (real Postgres, persisted to disk). Set `DATABASE_URL` to use an
external Postgres instead. The schema is created automatically on boot
(`src/instrumentation.ts`); for external Postgres you can also use `npx drizzle-kit push`.

Production: `npm run build && npm start`. **Do not deploy this app to serverless platforms**
(Vercel/Netlify) for anything beyond a static preview — downloads, ffmpeg and diarization need a
long-running Node server, a writable `.data/` directory, and local binaries.

## Android: share sheet (two options)

1. **Install the PWA** (fastest, works today): open the app over HTTPS on your phone →
   Chrome menu → *Add to Home screen*. YT Clipper is then a share target — YouTube's Share
   sheet lists **YT Clipper**, and shared links arrive at `/share` which enqueues the full
   pipeline automatically.
2. **Native wrapper** (`../android-wrapper/`): a small Capacitor app that registers
   `ACTION_SEND` / `ACTION_VIEW` intent filters natively. Build it with Android Studio; see its
   README. Use this if you want a standalone APK instead of a PWA.

Both hand the shared URL to the same `/share` endpoint; the server de-duplicates repeat jobs for
the same video, so double taps never process twice.

## Google Drive (one-time setup)

The app uses **server-side OAuth 2.0** with the least-privilege `drive.file` scope. Tokens are
stored only on the server (in the app database); the browser never sees them.

1. In [Google Cloud Console](https://console.cloud.google.com/) create (or pick) a project and
   **enable the Google Drive API**.
2. Configure the OAuth consent screen (External, add yourself as a test user, scope
   `…/auth/drive.file`). For an app used only by you, "Testing" mode is fine.
3. Create credentials → **OAuth client ID** → *Web application*.
   Add authorized redirect URI: `<your origin>/api/drive/callback`
   (e.g. `https://192-168-1-50.sslip.io/api/drive/callback`, or `http://localhost:3000/api/drive/callback`).
4. Put the values in `.env.local`:
   ```dotenv
   GOOGLE_CLIENT_ID=…apps.googleusercontent.com
   GOOGLE_CLIENT_SECRET=…
   ```
5. Restart the app → open **Settings (Google Drive panel) → Connect Google Drive** and approve.
   The connected account's email is shown; uploads now go to
   `YT Clipper / <Channel> / <Video title> / …` or to a custom destination folder
   (paste its Drive ID in Settings — handy for routing into an existing team folder).
6. Uploads are de-duplicated (same name + same size → skipped; name collision → ` (n)` suffix),
   never overwrite existing files, and every attempt is recorded in `drive_uploads`
   (visible in Settings → Upload activity). Failed items can be retried with
   **Retry failed (N)** or via `POST /api/drive/uploads/retry { "trackId": N }`.

Local files are never deleted automatically — uploads reference them until you delete a track.

## Optional AI stages

Both stages are **optional** — the app downloads, converts, clips and uploads fine without them.

**Speaker diarization (pyannote).** Accept the terms at
<https://huggingface.co/pyannote/speaker-diarization-community-1>, create a read token and set:

```dotenv
HF_TOKEN=hf_…
PYTHON_BIN=python3
```

`python3 -m pip install -r requirements-ai.txt` (pulls pyannote.audio; downloads model files on
first run — needs disk and internet; GPU if available). With it enabled, the automatic pipeline
diarises the audio, stores stable label ids (`SPEAKER_00…`, *not* real identities) per video,
creates clips per continuous same-speaker stretch (gap ≤ 1.5 s, min 20 s, max 60 clips — tunable
via `AUTO_CLIP_*`), and writes `SPEAKER_XX` + timestamps into each clip and the metadata/
diarization JSON uploaded to Drive. Failures degrade gracefully — the rest of the pipeline
continues. Note: diarization runs on the **server**, not on your tablet.

**Transcription (faster-whisper, optional).** `python3 -m pip install faster-whisper`, then:

```dotenv
ENABLE_TRANSCRIPTION=1
WHISPER_MODEL=small
```

Outputs `transcript.json` (timestamped segments) and `transcript.txt` next to `.data/transcripts/<id>.*`
and uploads them to `transcript/` in Drive.

## The processing pipeline

1. Link received → 2. Downloading → 3. Extracting audio (MP3 44.1 kHz stereo) → 4. Transcribing →
5. Detecting speakers → 6. Generating clips → 7. Uploading to Drive → 8. Completed.
Manual downloads (paste-a-URL also auto-runs the pipeline) show the same stepper in the UI.

Statuses `transcribing / diarizing / clipping / uploading / completed` extend the original
`queued … converting → ready` lifecycle; nothing deletes audio or clips on failure.

## HTTP API (selected)

- `POST /api/tracks { url, auto? }` — enqueue a job (returns existing job for the same video).
- `GET /api/tracks`, `GET /api/tracks/:id` — library + progress polling.
- `POST /api/clips { trackId, startMs, endMs, … }` — cut a clip (ffmpeg, sample-index accurate).
- `POST /api/drive/upload { kind: "package" | "clip" | "bundle", id }` — upload now.
- `GET /api/drive/uploads?trackId=` — upload attempt log; `POST /api/drive/uploads/retry`.
- `GET /api/drive/status`, `POST /api/drive/settings`, `POST /api/drive/disconnect`.
- `GET /share?url=…` — share-target sink (PWA / Android wrapper).

## Security notes

- Secrets live only in `.env.local` / server database. Nothing secret is shipped to the browser
  (the Drive OAuth token never leaves the server; the Hugging Face token is used only server-side).
- Private/LAN source URLs are refused by the importer (`YTC_ALLOW_PRIVATE_SOURCES=1` re-enables
  them for self-hosted testing, non-production only).
- Only download/process media you are allowed to use. Respect YouTube's Terms and copyright.
- `sdp-npm` and vendored binaries are integrity-checked by npm/pip when installed via the scripts.

## Testing

See the repository report. Core paths tested with: `npm run lint`, `npm run typecheck`,
`npm run build`, plus a local end-to-end run (download → convert → auto-clip → Drive failure
handling) using a locally-hosted test MP3, and an Android intent review. Not tested end-to-end:
a real YouTube fetch (network-restricted sandbox), a real Google Drive write (requires your
OAuth credentials), and the APK build (requires Android SDK) — all three are one-time steps for you.

## Troubleshooting

- **"yt-dlp … ok:false"** in the header badge → install/copy yt-dlp or set `YTDLP_PATH`.
- **"DATABASE_URL is required"** → fixed; the app now falls back to PGlite. If you see it, you're
  on a very old build.
- **Diarization is skipped** → `HF_TOKEN` unset or pyannote not installed (pipeline continues).
- **Drive: "token invalid_grant"** → revoke access at myaccount.google.com/permissions and
  reconnect from Settings.

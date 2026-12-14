# YTClip Studio

Pull the audio out of a YouTube link, convert it to MP3, then cut the exact section you want on a
waveform — with optional fades, gain and loudness normalization.

## How it works

| Step | What happens |
| --- | --- |
| 1. Paste a link | `src/lib/source.ts` classifies it (YouTube / direct audio file) and blocks private hosts. |
| 2. Background job | `src/lib/jobs.ts` runs `yt-dlp` to grab the best audio stream, then `ffmpeg` converts it to a single MP3 (`vendor/bin/…`). Progress + logs are polled live. |
| 3. Waveform | The browser decodes the MP3 with the Web Audio API and renders min/max peaks on a canvas. |
| 4. Cut | `POST /api/clips` runs `ffmpeg -ss … -t … -af …` with `libmp3lame` re-encode for frame-accurate trimming. |
| 5. Drive | `POST /api/drive/upload` streams the MP3 (or a ZIP of every clip) to `upload/drive/v3/files` using *your* Google credentials. |

### Features
- Drag-to-select, drag either edge handle, or type exact `m:ss.mmm` values.
- Click the ruler to scrub, scroll to zoom, `Shift+drag` to pan, `Zoom to clip` / `Fit`.
- Keyboard: `Space` play/pause, `[` / `]` set in/out at the playhead.
- Clip options: fade in/out (ms), gain (dB), loudness normalization, bitrate (128–320 kbps).
- Clip playback, inline rename, one-click MP3 download, `load range` to re-edit an old clip.
- Library with thumbnails, per-track progress + yt-dlp log, duplicate-video reuse, delete.

### Sending a clip to Google Drive

**Save to Google Drive** panel → *Connect account*. Credentials are kept in `localStorage` only and
sent with the single request that uploads — the server never persists them. Two ways in:

1. **Refresh token (recommended, doesn't expire)** — create an OAuth client ID in Cloud Console with
   redirect URI `https://developers.google.com/oauthplayground`, tick *Use your own OAuth credentials*
   in the playground, authorize `https://www.googleapis.com/auth/drive.file`, then copy the client id,
   client secret and refresh token into the panel.
2. **Access token (30 seconds of setup)** — paste the access token from Step 2 of the playground.
   It expires after an hour.

Then upload a single clip, the source MP3, or every clip of the track as one ZIP. Optional *Folder ID*
files land in that Drive folder instead of *My Drive*.

Downloads are also Drive-ready for every other route: `Content-Disposition` carries an RFC 6266
ASCII name plus an RFC 5987 UTF-8 name (em dashes and accents survive), `Content-Type: audio/mpeg`,
`Accept-Ranges`, and `Access-Control-Allow-Origin: *` so any external uploader can pull the file.

### Bundle endpoint

`GET /api/tracks/:id/bundle` → one ZIP with every clip (`?source=1` also includes the source MP3).
Built by `src/lib/zip.ts`, a ~100-line stored-entry ZIP writer (CRC-32, UTF-8 filename flag) — no
dependencies added.

## Layout

```
vendor/bin/{yt-dlp,ffmpeg,ffprobe}   self-contained binaries (no system install needed)
.data/{tracks,clips,tmp}/            generated media, keyed by database id
src/lib/                             bin resolution, media wrappers, job runner, URL rules
src/app/api/                         tracks / clips / tools / streaming route handlers
src/components/                      Studio (app shell) + WaveformEditor (canvas)
src/db/schema.ts                     tracks + clips tables (Drizzle)
```

`FFMPEG_PATH`, `FFPROBE_PATH` and `YTDLP_PATH` env vars override the vendored binaries.

## Notes

- Only YouTube links (or direct audio URLs) are accepted; local/private addresses are rejected.
- Sources longer than 3 hours are refused; files longer than 30 min skip the waveform preview to
  avoid exhausting browser memory (numeric trimming still works).
- Everything is for content you have the right to download and reuse.

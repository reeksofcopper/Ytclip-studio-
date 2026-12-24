# YTClip Studio

A YouTube/direct-audio workstation for precise MP3 clipping, waveform editing, and Google Drive export. The revamp branch adds **LocalVoice**, a local speaker-diarization workflow for separating interview hosts from local interviewees.

## Features

- Import audio from YouTube or a direct audio URL.
- Download the best available audio stream and prepare an MP3 source.
- Waveform selection, precise time fields, preview looping, fades, gain, and loudness normalization.
- Sample-index-based FFmpeg trimming to avoid input-side fast-seek offsets.
- Clip library, rename/delete, MP3 downloads, ZIP bundle export.
- Google Drive upload using the existing compatibility flow.
- LocalVoice: diarize speakers, preview a sample from each voice, mark the host, and create clips from the remaining speakers.

## Run the app

Requirements: Node.js, PostgreSQL, FFmpeg/ffprobe and yt-dlp (the repository's `vendor/bin` binaries are used when present).

```bash
cd youtube-audio-clipping-tool
npm install
cp .env.example .env.local
```

Set `DATABASE_URL` in `.env.local`, then initialize the schema using the Drizzle configuration:

```bash
npx drizzle-kit push
npm run dev
```

Open http://localhost:3000.

## LocalVoice setup

LocalVoice runs the open-source `pyannote/speaker-diarization-community-1` pipeline on the same machine/server as the app. It does not send audio to a hosted diarization API.

1. Install Python 3.10+.
2. Accept the model conditions at https://huggingface.co/pyannote/speaker-diarization-community-1.
3. Create a Hugging Face read token.
4. Install the optional Python dependency:

```bash
python -m pip install -r requirements-ai.txt
```

5. Put the token in the private `.env.local` file:

```dotenv
HF_TOKEN=your_hugging_face_token
PYTHON_BIN=python3
```

Restart Next.js after changing environment variables. On Windows, the default Python executable is `python`; override it with `PYTHON_BIN` if needed. The first analysis downloads model files, so it needs internet access and sufficient disk space. GPU acceleration is used automatically when PyTorch detects CUDA; CPU inference is supported but can be slow.

### Host-versus-local workflow

1. Import a complete interview.
2. Select **Detect speakers** in the LocalVoice panel.
3. Listen to the sample from each detected speaker.
4. Mark the host speaker. This is a per-video manual confirmation in the first version.
5. Create clips from the remaining speaker turns and review the generated clips.

Diarization detects *which voice spoke when*. It cannot infer a person's role from voice identity alone. The first version therefore asks you to identify the host; automatic role inference and persistent host voice profiles are future work. Overlapping speech can be imperfect, so review clips before publishing.

## Google Drive

The current Drive integration uses a compatibility flow where credentials are sent only with the request that performs an upload. Browser credentials now live in `sessionStorage` for the current tab rather than persistent `localStorage`. This is not yet a full server-side Google OAuth connection flow; do not use a shared/public computer, and disconnect/close the tab after use. Never commit OAuth credentials or tokens.

## Private data and secrets

- Copy `.env.example` to `.env.local`; never commit real values.
- `.gitignore` excludes environment files, local media, the `.data` directory, Python environments, and caches.
- Keep private Nepali voice recordings outside the repository. The analyzer only processes audio already imported into the app's local media store.

## Limits and known work

- Source audio is currently converted to MP3 during import, then the selected clip is encoded again. A future improvement should retain the original bestaudio stream and encode only the final clip.
- Speaker diarization is a local inference workload and may take several minutes for long recordings.
- The host must be selected manually in this first implementation; automatic host inference and voice enrollment are not implemented yet.
- Google Drive still needs a proper server-side OAuth flow and resumable uploads.
- Run `npm run lint`, `npm run typecheck`, and `npm run build` before deploying.

Only download and reuse content and voice recordings for which you have the necessary rights and permissions.

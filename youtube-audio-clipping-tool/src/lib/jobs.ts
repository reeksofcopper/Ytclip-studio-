import fs from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { tracks, type Track } from "@/db/schema";
import { bin } from "./bin";
import { run, probe } from "./media";
import {
  ensureDirs,
  jobTmpDir,
  removeQuietly,
  trackFile,
  fileSize as fileSizeOf,
} from "./store";
import type { ParsedSource } from "./source";

export type JobState = {
  trackId: number;
  status:
    | "queued"
    | "fetching"
    | "downloading"
    | "converting"
    | "ready"
    | "transcribing"
    | "diarizing"
    | "clipping"
    | "uploading"
    | "completed"
    | "failed";
  stage: string;
  progress: number;
  log: string[];
  error?: string;
  startedAt: number;
};

const globalForJobs = globalThis as typeof globalThis & {
  __ytclipJobs?: Map<number, JobState>;
};

const registry: Map<number, JobState> =
  globalForJobs.__ytclipJobs ?? new Map<number, JobState>();
globalForJobs.__ytclipJobs = registry;

export function getJob(trackId: number): JobState | undefined {
  return registry.get(trackId);
}

const BUSY_STATUSES = [
  "queued",
  "fetching",
  "downloading",
  "converting",
  "transcribing",
  "diarizing",
  "clipping",
  "uploading",
] as const;

export function isRunning(status: string): boolean {
  return (BUSY_STATUSES as readonly string[]).includes(status);
}

/** Stage helpers shared with the automatic pipeline. */
export function pipelineState(trackId: number): JobState | undefined {
  return registry.get(trackId);
}

export function setPipelineStage(
  trackId: number,
  status: JobState["status"],
  stage: string,
  progress: number,
  detail?: string,
): void {
  const state = registry.get(trackId);
  if (state) {
    state.status = status;
    state.stage = stage;
    state.progress = progress;
  }
  if (detail) logLine(trackId, detail);
  void persist(trackId);
}

export function pipelineLog(trackId: number, line: string): void {
  logLine(trackId, line);
}

const STALE_MS = 10 * 60 * 1000;

/**
 * If the server restarted mid-download, rows can be stuck in a busy state with
 * no in-memory job. Flag those as failed and drop rows whose file vanished.
 */
export async function reconcileStale(rows: Track[]): Promise<void> {
  const now = Date.now();
  for (const row of rows) {
    if (isRunning(row.status) && !registry.has(row.id)) {
      if (now - row.updatedAt.getTime() > STALE_MS) {
        await db
          .update(tracks)
          .set({
            status: "failed",
            stage: "failed",
            progress: 100,
            error: "The conversion was interrupted (server restarted). Try again.",
            updatedAt: new Date(),
          })
          .where(eq(tracks.id, row.id));
        row.status = "failed";
        row.stage = "failed";
        row.error = "The conversion was interrupted (server restarted). Try again.";
      }
    } else if (row.status === "ready" && !fs.existsSync(trackFile(row.id))) {
      await db
        .update(tracks)
        .set({ status: "failed", stage: "failed", progress: 100, error: "The audio file is missing on disk." })
        .where(eq(tracks.id, row.id));
      row.status = "failed";
      row.error = "The audio file is missing on disk.";
    }
  }
}

const MAX_DURATION_SEC = 3 * 60 * 60; // 3 hours
const MAX_LOG_LINES = 80;

type Meta = {
  title?: string;
  channel?: string | null;
  thumbnailUrl?: string | null;
  durationSec?: number;
  videoId?: string | null;
};

export function startTrackJob(
  trackId: number,
  source: ParsedSource,
  options: { auto?: boolean } = {},
): void {
  if (registry.has(trackId)) return;
  const state: JobState = {
    trackId,
    status: "fetching",
    stage: "Link received",
    progress: 3,
    log: [],
    startedAt: Date.now(),
  };
  registry.set(trackId, state);
  void runJob(trackId, source, { auto: options.auto === true }).catch((err) => {
    fail(trackId, err instanceof Error ? err.message : String(err));
  });
}

function logLine(trackId: number, line: string): void {
  const state = registry.get(trackId);
  if (!state) return;
  state.log.push(line);
  if (state.log.length > MAX_LOG_LINES) {
    state.log.splice(0, state.log.length - MAX_LOG_LINES);
  }
}

async function persist(
  trackId: number,
  extra: Partial<typeof tracks.$inferInsert> = {},
): Promise<void> {
  const state = registry.get(trackId);
  const payload: Partial<typeof tracks.$inferInsert> = { updatedAt: new Date(), ...extra };
  if (state) {
    payload.status = extra.status ?? state.status;
    payload.stage = extra.stage ?? state.stage;
    payload.progress = extra.progress ?? state.progress;
    payload.logText = state.log.join("\n").slice(-8000);
    if (state.error) payload.error = state.error;
  }
  try {
    await db.update(tracks).set(payload).where(eq(tracks.id, trackId));
  } catch {
    /* the polling route still reads in-memory state */
  }
}

function fail(trackId: number, message: string): void {
  const state = registry.get(trackId);
  if (state) {
    state.status = "failed";
    state.stage = "failed";
    state.progress = 100;
    state.error = message;
    logLine(trackId, `ERROR: ${message}`);
  }
  void persist(trackId, { status: "failed", stage: "failed", progress: 100, error: message });
}

async function runJob(
  trackId: number,
  source: ParsedSource,
  options: { auto?: boolean } = {},
): Promise<void> {
  ensureDirs();
  const tmpDir = jobTmpDir(`t${trackId}-${Date.now().toString(36)}`);
  try {
    let meta: Meta = {};
    let mp3Path: string;

    if (source.kind === "youtube") {
      meta = await fetchYoutubeMeta(trackId, source.url);
      if ((meta.durationSec ?? 0) > MAX_DURATION_SEC) {
        throw new Error(
          `That video is ${Math.round((meta.durationSec ?? 0) / 60)} minutes long — the limit is 3 hours.`,
        );
      }
      if (meta.title) {
        logLine(trackId, `Title: ${meta.title}`);
      }
      await persist(trackId, {
        title: meta.title ?? "YouTube audio",
        channel: meta.channel ?? null,
        thumbnailUrl: meta.thumbnailUrl ?? null,
        durationSec: meta.durationSec ?? null,
        videoId: meta.videoId ?? null,
      });
      mp3Path = await downloadYoutube(trackId, source.url, tmpDir);
    } else {
      meta = {
        title: guessDirectName(source.url),
      };
      await persist(trackId, { title: meta.title });
      mp3Path = await downloadDirect(trackId, source.url, tmpDir);
    }

    const state = registry.get(trackId);
    if (state) {
      state.status = "converting";
      state.stage = "Verifying MP3";
      state.progress = 96;
    }
    await persist(trackId, {
      status: "converting",
      stage: "Verifying MP3",
      progress: 96,
    });

    const info = await probe(mp3Path);
    if (!info || !info.durationSec) {
      throw new Error("The converted file could not be read as audio.");
    }

    const finalPath = trackFile(trackId);
    fs.renameSync(mp3Path, finalPath);
    removeQuietly(tmpDir);

    const state2 = registry.get(trackId);
    if (state2) {
      state2.status = "ready";
      state2.stage = "ready";
      state2.progress = 100;
    }
    await persist(trackId, {
      status: "ready",
      stage: "ready",
      progress: 100,
      error: null,
      fileName: path.basename(finalPath),
      fileSize: fileSizeOf(finalPath),
      bitrateKbps: info.bitrateKbps,
      durationSec: info.durationSec,
      channel: meta.channel ?? null,
    });
    logLine(trackId, `Done — ${(info.durationSec / 60).toFixed(2)} min MP3 ready.`);

    if (options.auto) {
      const { runAutoPipeline } = await import("./pipeline");
      await runAutoPipeline(trackId);
    }
  } catch (err) {
    removeQuietly(tmpDir);
    fail(
      trackId,
      err instanceof Error ? err.message : "The download failed for an unknown reason.",
    );
  }
}

function guessDirectName(url: string): string {
  try {
    const parsed = new URL(url);
    const base = path.basename(parsed.pathname);
    return base.replace(/\.[a-z0-9]+$/i, "") || parsed.hostname;
  } catch {
    return "Imported audio";
  }
}

async function fetchYoutubeMeta(trackId: number, url: string): Promise<Meta> {
  const state = registry.get(trackId);
  if (state) {
    state.stage = "Reading video info";
    state.progress = 5;
  }
  logLine(trackId, `Reading video info…`);
  const res = await run(
    bin("yt-dlp"),
    [
      "--no-warnings",
      "--no-playlist",
      "--no-call-home",
      "--socket-timeout",
      "20",
      "--retries",
      "3",
      "--dump-single-json",
      "--skip-download",
      url,
    ],
    { timeout: 120_000 },
  );
  if (!res.ok) {
    throw new Error(cleanYtError(res.stderr || res.stdout));
  }
  try {
    const json = JSON.parse(res.stdout) as {
      id?: string;
      title?: string;
      channel?: string;
      uploader?: string;
      duration?: number;
      thumbnail?: string;
      is_live?: boolean;
    };
    if (json.is_live) throw new Error("Live streams are not supported — try a finished video.");
    return {
      videoId: json.id ?? null,
      title: json.title ?? "YouTube audio",
      channel: json.channel ?? json.uploader ?? null,
      thumbnailUrl: json.thumbnail ?? null,
      durationSec: typeof json.duration === "number" ? json.duration : undefined,
    };
  } catch (err) {
    if (err instanceof Error && err.message.includes("Live streams")) throw err;
    throw new Error("Could not read the video information from YouTube.");
  }
}

async function downloadYoutube(trackId: number, url: string, tmpDir: string): Promise<string> {
  const state = registry.get(trackId);
  if (state) {
    state.status = "downloading";
    state.stage = "Downloading audio";
    state.progress = 8;
  }
  await persist(trackId, { status: "downloading", stage: "Downloading audio", progress: 8 });

  let lastPersistedProgress = 8;
  const outTemplate = path.join(tmpDir, "source.%(ext)s");

  const res = await run(
    bin("yt-dlp"),
    [
      "--no-warnings",
      "--no-playlist",
      "--newline",
      "--no-part",
      "--no-cache-dir",
      "--socket-timeout",
      "20",
      "--retries",
      "3",
      "--concurrent-fragments",
      "4",
      "-f",
      "bestaudio[acodec!=none]/bestaudio/best[acodec!=none]/best",
      "--ffmpeg-location",
      bin("ffmpeg"),
      "--extract-audio",
      "--audio-format",
      "mp3",
      "--audio-quality",
      "0",
      "--embed-metadata",
      "--postprocessor-args",
      "ffmpeg:-ar 44100 -ac 2 -write_xing 1 -id3v2_version 3",
      "-o",
      outTemplate,
      url,
    ],
    {
      timeout: 900_000,
      onStdoutLine: (line) => {
        logLine(trackId, line);
        const pct = /\[download\]\s+(\d+(?:\.\d+)?)%/.exec(line);
        const state2 = registry.get(trackId);
        if (pct && state2) {
          const value = Number(pct[1]);
          state2.progress = Math.min(90, 8 + Math.round(value * 0.78));
          state2.stage = `Downloading audio ${Math.round(value)}%`;
          if (state2.progress - lastPersistedProgress >= 6) {
            lastPersistedProgress = state2.progress;
            void persist(trackId);
          }
          return;
        }
        if (/\[ExtractAudio\]/.test(line) && state2) {
          state2.status = "converting";
          state2.stage = "Converting to MP3";
          state2.progress = 92;
          void persist(trackId, {
            status: "converting",
            stage: "Converting to MP3",
            progress: 92,
          });
        }
      },
      onStderrLine: (line) => logLine(trackId, line),
    },
  );

  if (!res.ok) {
    throw new Error(cleanYtError(res.stderr || res.stdout));
  }

  const produced = findProducedAudio(tmpDir);
  if (!produced) throw new Error("yt-dlp finished but produced no audio file.");
  return produced;
}

async function downloadDirect(trackId: number, url: string, tmpDir: string): Promise<string> {
  const state = registry.get(trackId);
  if (state) {
    state.status = "downloading";
    state.stage = "Fetching audio";
    state.progress = 40;
  }
  await persist(trackId, { status: "downloading", stage: "Fetching audio", progress: 40 });
  logLine(trackId, "Downloading and transcoding the audio file…");

  const outFile = path.join(tmpDir, "source.mp3");
  const res = await run(
    bin("ffmpeg"),
    ["-y", "-v", "error", "-i", url, "-vn", "-codec:a", "libmp3lame", "-b:a", "192k", "-ar", "44100", "-ac", "2", outFile],
    { timeout: 900_000 },
  );
  if (!res.ok || !fs.existsSync(outFile)) {
    throw new Error(cleanYtError(res.stderr || "That link could not be downloaded as audio."));
  }
  const st = registry.get(trackId);
  if (st) {
    st.progress = 95;
    st.stage = "Converting to MP3";
  }
  return outFile;
}

function findProducedAudio(dir: string): string | null {
  const preferred = path.join(dir, "source.mp3");
  if (fs.existsSync(preferred)) return preferred;
  try {
    const files = fs
      .readdirSync(dir)
      .filter((f) => /^source\./i.test(f))
      .sort((a, b) => fs.statSync(path.join(dir, b)).size - fs.statSync(path.join(dir, a)).size);
    return files.length > 0 ? path.join(dir, files[0]) : null;
  } catch {
    return null;
  }
}

function cleanYtError(raw: string): string {
  const text = (raw || "").trim();
  if (!text) return "The download failed.";
  const lines = text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .filter((l) => !/^WARNING/i.test(l));
  const interesting = lines.slice(-4).join(" ");
  const clipped = interesting.slice(0, 500);
  return clipped || "The download failed.";
}

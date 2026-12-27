/**
 * Automatic processing pipeline — triggered after a track finishes converting
 * when the job was started with auto=true (Android share flow / /share link).
 *
 * Order:
 *   4 Transcribing (optional — only when ENABLE_TRANSCRIPTION=1 and faster-whisper is installed)
 *   5 Detecting speakers (optional — only when HF_TOKEN is set and pyannote is installed)
 *   6 Generating clips (from diarization turns; skipped gracefully without diarization)
 *   7 Uploading to Drive (only when the account is connected in Settings)
 *   8 Completed
 *
 * Every optional stage degrades independently: a missing model or absent Drive
 * connection never destroys the downloaded audio or already-created clips.
 * Completed clips are never deleted by this pipeline.
 */
import fs from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { db, dbReady } from "@/db";
import { speakerSegments, tracks } from "@/db/schema";
import { createClipForTrack } from "./clips";
import { setPipelineStage, pipelineLog } from "./jobs";
import { uploadTrackPackage } from "./driveUploadService";
import { getDriveSettings } from "./settings";
import { trackFile, transcriptBase } from "./store";

const execFileAsync = promisify(execFile);

const AUTO_CLIP_MIN_SEC = Number(process.env.AUTO_CLIP_MIN_SEC ?? 20);
const AUTO_CLIP_MAX_SEC = Number(process.env.AUTO_CLIP_MAX_SEC ?? 15 * 60);
const AUTO_CLIP_MAX_COUNT = Number(process.env.AUTO_CLIP_MAX_COUNT ?? 60);
const MERGE_GAP_SEC = Number(process.env.AUTO_CLIP_MERGE_GAP_SEC ?? 1.5);
const MIN_TURN_SEC = 0.15;

type DiarizeResult = {
  speakers: string[];
  segments: Array<{ speaker: string; start: number; end: number }>;
};

async function runTranscription(trackId: number, audioPath: string): Promise<boolean> {
  if ((process.env.ENABLE_TRANSCRIPTION ?? "").trim() !== "1") {
    pipelineLog(trackId, "Transcription skipped — set ENABLE_TRANSCRIPTION=1 to enable faster-whisper.");
    return false;
  }
  setPipelineStage(trackId, "transcribing", "Transcribing", 84);
  const python = process.env.PYTHON_BIN || (process.platform === "win32" ? "python" : "python3");
  const script = path.join(process.cwd(), "scripts", "transcribe.py");
  const base = transcriptBase(trackId);
  const model = process.env.WHISPER_MODEL?.trim() || "small";
  try {
    const { stdout } = await execFileAsync(python, [script, audioPath, base, model], {
      cwd: process.cwd(),
      env: { ...process.env },
      timeout: 30 * 60 * 1000,
      maxBuffer: 16 * 1024 * 1024,
      windowsHide: true,
    });
    pipelineLog(trackId, stdout.trim().slice(0, 500) || "Transcription finished.");
    return fs.existsSync(`${base}.json`);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    pipelineLog(trackId, `Transcription unavailable (continuing): ${message.slice(0, 300)}`);
    return false;
  }
}

async function runDiarization(trackId: number, audioPath: string): Promise<DiarizeResult | null> {
  if (!process.env.HF_TOKEN?.trim()) {
    pipelineLog(trackId, "Speaker detection skipped — HF_TOKEN is not set.");
    return null;
  }
  setPipelineStage(trackId, "diarizing", "Detecting speakers", 88);
  const python = process.env.PYTHON_BIN || (process.platform === "win32" ? "python" : "python3");
  const script = path.join(process.cwd(), "scripts", "analyze_speakers.py");
  try {
    const { stdout } = await execFileAsync(python, [script, audioPath], {
      cwd: process.cwd(),
      env: { ...process.env },
      timeout: 30 * 60 * 1000,
      maxBuffer: 16 * 1024 * 1024,
      windowsHide: true,
    });
    const result = JSON.parse(stdout.trim()) as DiarizeResult;
    if (!Array.isArray(result.speakers) || !Array.isArray(result.segments)) {
      throw new Error("The diarization worker returned an invalid response.");
    }
    // Persist segments (replacing any from a previous run for this track).
    await db.delete(speakerSegments).where(eq(speakerSegments.trackId, trackId));
    if (result.segments.length > 0) {
      await db.insert(speakerSegments).values(
        result.segments.map((seg) => ({
          trackId,
          speaker: String(seg.speaker),
          startMs: Math.max(0, Math.round(seg.start * 1000)),
          endMs: Math.max(0, Math.round(seg.end * 1000)),
        })),
      );
    }
    pipelineLog(trackId, `Detected ${result.speakers.length} speaker(s) across ${result.segments.length} turns.`);
    return result;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const safe = message.includes("ENOENT")
      ? "Python was not found. Install Python and set PYTHON_BIN if needed."
      : message.slice(0, 300);
    pipelineLog(trackId, `Speaker detection failed (continuing without it): ${safe}`);
    return null;
  }
}

/**
 * Merge consecutive same-speaker turns (gap ≤ MERGE_GAP_SEC) into clip ranges.
 */
export function planClipRanges(
  segments: Array<{ speaker: string; startMs: number; endMs: number }>,
): Array<{ speaker: string; startMs: number; endMs: number }> {
  const sorted = [...segments].sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  const merged: Array<{ speaker: string; startMs: number; endMs: number }> = [];
  for (const seg of sorted) {
    const duration = seg.endMs - seg.startMs;
    if (duration < MIN_TURN_SEC * 1000) continue;
    const last = merged[merged.length - 1];
    if (
      last &&
      last.speaker === seg.speaker &&
      seg.startMs - last.endMs <= MERGE_GAP_SEC * 1000
    ) {
      last.endMs = Math.max(last.endMs, seg.endMs);
      continue;
    }
    merged.push({ speaker: seg.speaker, startMs: seg.startMs, endMs: seg.endMs });
  }
  // Drop ranges that are far too short; keep chunks within the max length.
  const planned: Array<{ speaker: string; startMs: number; endMs: number }> = [];
  for (const range of merged) {
    const durationMs = range.endMs - range.startMs;
    if (durationMs < AUTO_CLIP_MIN_SEC * 1000) continue;
    // Split overly long ranges into AUTO_CLIP_MAX_SEC chunks.
    let start = range.startMs;
    while (range.endMs - start > AUTO_CLIP_MAX_SEC * 1000) {
      planned.push({ speaker: range.speaker, startMs: start, endMs: start + AUTO_CLIP_MAX_SEC * 1000 });
      start += AUTO_CLIP_MAX_SEC * 1000;
      if (planned.length >= AUTO_CLIP_MAX_COUNT) return planned;
    }
    planned.push({ speaker: range.speaker, startMs: start, endMs: range.endMs });
    if (planned.length >= AUTO_CLIP_MAX_COUNT) return planned;
  }
  return planned;
}

async function generateClips(trackId: number, diarization: DiarizeResult | null): Promise<number> {
  if (!diarization || diarization.segments.length === 0) {
    pipelineLog(trackId, "Clip generation skipped — no diarization segments available.");
    return 0;
  }
  setPipelineStage(trackId, "clipping", "Generating clips", 92);
  const stored = diarization.segments.map((s) => ({
    speaker: s.speaker,
    startMs: Math.max(0, Math.round(s.start * 1000)),
    endMs: Math.max(0, Math.round(s.end * 1000)),
  }));
  const plan = planClipRanges(stored);
  let createdCount = 0;
  const perSpeaker = new Map<string, number>();
  for (const range of plan) {
    const n = (perSpeaker.get(range.speaker) ?? 0) + 1;
    perSpeaker.set(range.speaker, n);
    const startSec = Math.floor(range.startMs / 1000);
    const endSec = Math.floor(range.endMs / 1000);
    const mmss = (sec: number) =>
      `${String(Math.floor(sec / 60)).padStart(2, "0")}:${String(sec % 60).padStart(2, "0")}`;
    const title = `${range.speaker} #${n} (${mmss(startSec)}-${mmss(endSec)})`;
    try {
      await createClipForTrack({
        trackId,
        startMs: range.startMs,
        endMs: range.endMs,
        title,
        speaker: range.speaker,
        autoGenerated: true,
        bitrateKbps: 192,
      });
      createdCount += 1;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      pipelineLog(trackId, `Clip ${title} failed (continuing): ${message.slice(0, 200)}`);
    }
  }
  pipelineLog(trackId, `Generated ${createdCount} clip(s) automatically.`);
  return createdCount;
}

async function uploadToDrive(trackId: number): Promise<{ ok: boolean; message: string | null }> {
  const settings = await getDriveSettings();
  if (!settings.connected) {
    pipelineLog(trackId, "Google Drive is not connected — clips kept on disk. Connect it in Settings and tap “Upload to Drive”.");
    return { ok: false, message: "Google Drive is not connected." };
  }
  setPipelineStage(trackId, "uploading", "Uploading to Drive", 96);
  try {
    const summary = await uploadTrackPackage(trackId);
    pipelineLog(
      trackId,
      `Drive upload: ${summary.uploaded} uploaded, ${summary.skipped} already on Drive, ${summary.failed} failed.`,
    );
    if (summary.failed > 0) {
      return { ok: false, message: `${summary.failed} upload(s) failed — use “Retry failed uploads” in Settings.` };
    }
    return { ok: true, message: null };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    pipelineLog(trackId, `Drive upload failed: ${message.slice(0, 300)}`);
    return { ok: false, message: message.slice(0, 300) };
  }
}

/** Entry point called by the job runner after the track reaches "ready". */
export async function runAutoPipeline(trackId: number): Promise<void> {
  await dbReady();
  const audioPath = trackFile(trackId);
  if (!fs.existsSync(audioPath)) {
    setPipelineStage(trackId, "completed", "Completed (audio missing)", 100, "The converted file was not found — skipping the automatic pipeline.");
    return;
  }

  try {
    await runTranscription(trackId, audioPath);
    const diarization = await runDiarization(trackId, audioPath);
    await generateClips(trackId, diarization);
    const upload = await uploadToDrive(trackId);

    const stage = upload.ok
      ? "Completed"
      : upload.message
        ? `Completed — ${upload.message}`
        : "Completed";
    setPipelineStage(trackId, "completed", stage, 100);
    await db
      .update(tracks)
      .set({
        status: "completed",
        stage,
        progress: 100,
        error: upload.ok ? null : upload.message,
        updatedAt: new Date(),
      })
      .where(eq(tracks.id, trackId));
  } catch (err) {
    // Never lose the downloaded audio — mark completed with the error noted.
    const message = err instanceof Error ? err.message : String(err);
    pipelineLog(trackId, `Automatic pipeline error: ${message.slice(0, 300)}`);
    setPipelineStage(trackId, "completed", "Completed with errors", 100, message.slice(0, 200));
    await db
      .update(tracks)
      .set({
        status: "completed",
        stage: "Completed with errors",
        progress: 100,
        error: message.slice(0, 500),
        updatedAt: new Date(),
      })
      .where(eq(tracks.id, trackId));
  }
}

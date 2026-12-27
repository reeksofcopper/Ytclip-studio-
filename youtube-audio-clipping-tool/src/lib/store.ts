import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();

export const DATA_DIR = path.join(ROOT, ".data");
export const TRACK_DIR = path.join(DATA_DIR, "tracks");
export const CLIP_DIR = path.join(DATA_DIR, "clips");
export const TMP_DIR = path.join(DATA_DIR, "tmp");

export function ensureDirs(): void {
  for (const dir of [DATA_DIR, TRACK_DIR, CLIP_DIR, TMP_DIR]) {
    try {
      fs.mkdirSync(dir, { recursive: true });
    } catch {
      /* ignore */
    }
  }
}

export function trackFile(id: number): string {
  return path.join(TRACK_DIR, `${id}.mp3`);
}

export function clipFile(id: number): string {
  return path.join(CLIP_DIR, `${id}.mp3`);
}

export function jobTmpDir(key: string): string {
  const dir = path.join(TMP_DIR, key.replace(/[^a-zA-Z0-9_-]/g, ""));
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function removeQuietly(target: string): void {
  try {
    fs.rmSync(target, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
}

export function fileSize(target: string): number {
  try {
    return fs.statSync(target).size;
  } catch {
    return 0;
  }
}

/** Base path (no extension) for a track's transcript files under .data/transcripts/. */
export function transcriptBase(trackId: number): string {
  const dir = path.join(DATA_DIR, "transcripts");
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch {
    /* ignore */
  }
  return path.join(dir, String(trackId));
}

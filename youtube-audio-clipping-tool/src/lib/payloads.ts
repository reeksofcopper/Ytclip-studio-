import fs from "node:fs";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { clips, tracks } from "@/db/schema";
import { buildZip, zipSafeName, type ZipEntry } from "./zip";
import { clipFile, trackFile } from "./store";

export type Payload = {
  name: string;
  mimeType: string;
  data: Buffer;
};

const MAX_BYTES = 400 * 1024 * 1024;

function safeRead(file: string): Buffer {
  const stat = fs.statSync(file);
  if (stat.size > MAX_BYTES) {
    throw new Error(`That file is ${(stat.size / 1024 / 1024).toFixed(0)} MB — the limit is 400 MB.`);
  }
  return fs.readFileSync(file);
}

/** Read a single cut clip as an upload-ready buffer. */
export async function clipPayload(id: number): Promise<Payload | null> {
  const rows = await db.select().from(clips).where(eq(clips.id, id)).limit(1);
  const clip = rows[0];
  if (!clip) return null;
  const file = clipFile(id);
  if (!fs.existsSync(file)) return null;
  return {
    name: `${zipSafeName(clip.title, `clip-${id}`)}.mp3`,
    mimeType: "audio/mpeg",
    data: safeRead(file),
  };
}

/** Read the source MP3 for a track. */
export async function trackPayload(id: number): Promise<Payload | null> {
  const rows = await db.select().from(tracks).where(eq(tracks.id, id)).limit(1);
  const track = rows[0];
  if (!track) return null;
  const file = trackFile(id);
  if (!fs.existsSync(file)) return null;
  return {
    name: `${zipSafeName(track.title, `track-${id}`)}.mp3`,
    mimeType: "audio/mpeg",
    data: safeRead(file),
  };
}

/**
 * Bundle every clip of a track into one ZIP (plus the source MP3 when asked),
 * so a whole session can be dropped into Drive as a single upload.
 */
export async function bundlePayload(trackId: number, includeSource: boolean): Promise<Payload | null> {
  const rows = await db.select().from(tracks).where(eq(tracks.id, trackId)).limit(1);
  const track = rows[0];
  if (!track) return null;

  const clipRows = await db.select().from(clips).where(eq(clips.trackId, trackId));
  const entries: ZipEntry[] = [];
  const used = new Set<string>();

  const uniqueName = (name: string) => {
    if (!used.has(name)) {
      used.add(name);
      return name;
    }
    const dot = name.lastIndexOf(".");
    const base = dot > 0 ? name.slice(0, dot) : name;
    const ext = dot > 0 ? name.slice(dot) : "";
    let index = 2;
    let candidate = `${base} (${index})${ext}`;
    while (used.has(candidate)) {
      index += 1;
      candidate = `${base} (${index})${ext}`;
    }
    used.add(candidate);
    return candidate;
  };

  for (const clip of clipRows) {
    const file = clipFile(clip.id);
    if (!fs.existsSync(file)) continue;
    entries.push({
      name: uniqueName(zipSafeName(clip.title, `clip-${clip.id}`) + ".mp3"),
      data: safeRead(file),
    });
  }

  if (includeSource) {
    const sourceFile = trackFile(trackId);
    if (fs.existsSync(sourceFile)) {
      entries.push({
        name: uniqueName(zipSafeName(track.title, `track-${trackId}`) + ".mp3"),
        data: safeRead(sourceFile),
      });
    }
  }

  if (entries.length === 0) return null;

  return {
    name: `${zipSafeName(track.title, `track-${trackId}`)}${includeSource ? " (full)" : " clips"}.zip`,
    mimeType: "application/zip",
    data: buildZip(entries),
  };
}

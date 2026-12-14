import fs from "node:fs";
import path from "node:path";
import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { clips, tracks } from "@/db/schema";
import { toClipDTO } from "@/lib/dto";
import { cutClip, probe } from "@/lib/media";
import { clipFile, removeQuietly, trackFile } from "@/lib/store";

export const dynamic = "force-dynamic";

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.round(num)));
}

function clampNum(value: unknown, min: number, max: number, fallback: number): number {
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

export async function GET(request: Request) {
  const trackIdParam = new URL(request.url).searchParams.get("trackId");
  const trackId = trackIdParam ? Number(trackIdParam) : null;

  const rows = Number.isInteger(trackId) && trackId
    ? await db.select().from(clips).where(eq(clips.trackId, trackId)).orderBy(desc(clips.createdAt))
    : await db.select().from(clips).orderBy(desc(clips.createdAt)).limit(200);

  return Response.json({ clips: rows.map(toClipDTO) });
}

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ error: "Invalid request body." }, { status: 400 });
  }

  const trackId = clampInt(body.trackId, 0, Number.MAX_SAFE_INTEGER, 0);
  if (!trackId) return Response.json({ error: "Pick a track first." }, { status: 400 });

  const trackRows = await db.select().from(tracks).where(eq(tracks.id, trackId)).limit(1);
  const track = trackRows[0];
  if (!track) return Response.json({ error: "Unknown track." }, { status: 404 });
  if (track.status !== "ready") {
    return Response.json({ error: "That track is still converting." }, { status: 409 });
  }

  const sourcePath = trackFile(trackId);
  if (!fs.existsSync(sourcePath)) {
    return Response.json({ error: "The source audio file is missing on disk." }, { status: 410 });
  }

  const info = await probe(sourcePath);
  const trackDurationMs = Math.round((info?.durationSec ?? track.durationSec ?? 0) * 1000);
  if (!trackDurationMs) {
    return Response.json({ error: "Could not read the source duration." }, { status: 500 });
  }

  const startMs = clampInt(body.startMs, 0, Math.max(0, trackDurationMs - 100), 0);
  const endMs = clampInt(body.endMs, 0, trackDurationMs, trackDurationMs);
  if (endMs - startMs < 200) {
    return Response.json(
      { error: "A clip needs to be at least 0.2 seconds long." },
      { status: 400 },
    );
  }

  const fadeInMs = clampInt(body.fadeInMs, 0, 10_000, 0);
  const fadeOutMs = clampInt(body.fadeOutMs, 0, 10_000, 0);
  const gainDb = Math.round(clampNum(body.gainDb, -20, 20, 0) * 10) / 10;
  const normalized = body.normalized === true || body.normalized === "true";
  const bitrateKbps = [128, 160, 192, 256, 320].includes(Number(body.bitrateKbps))
    ? Number(body.bitrateKbps)
    : 192;

  const rawTitle = typeof body.title === "string" ? body.title.trim() : "";
  const fallbackTitle = `${track.title.slice(0, 40)} [${(startMs / 1000).toFixed(1)}s-${(endMs / 1000).toFixed(1)}s]`;
  const title = (rawTitle || fallbackTitle).slice(0, 120);

  const [created] = await db
    .insert(clips)
    .values({
      trackId,
      title,
      startMs,
      endMs,
      durationMs: endMs - startMs,
      fadeInMs,
      fadeOutMs,
      gainDb,
      normalized,
      bitrateKbps,
      fileName: "pending.mp3",
      fileSize: 0,
    })
    .returning();

  const outFile = clipFile(created.id);
  const result = await cutClip({
    file: sourcePath,
    outFile,
    startSec: startMs / 1000,
    endSec: endMs / 1000,
    fadeInSec: fadeInMs / 1000,
    fadeOutSec: fadeOutMs / 1000,
    gainDb,
    normalize: normalized,
    bitrateKbps,
    title,
    artist: track.channel ?? undefined,
    comment: `Cut from ${track.sourceUrl}`,
  });

  if (!result.ok || !fs.existsSync(outFile)) {
    removeQuietly(outFile);
    await db.delete(clips).where(eq(clips.id, created.id));
    const detail = (result.stderr || "").trim().slice(0, 400);
    return Response.json(
      { error: detail ? `ffmpeg: ${detail}` : "The clip could not be created." },
      { status: 500 },
    );
  }

  const clipInfo = await probe(outFile);
  const realDurationMs = Math.round((clipInfo?.durationSec ?? (endMs - startMs) / 1000) * 1000);
  const size = fs.statSync(outFile).size;

  const [updated] = await db
    .update(clips)
    .set({
      fileName: path.basename(outFile),
      fileSize: size,
      durationMs: realDurationMs,
    })
    .where(eq(clips.id, created.id))
    .returning();
  return Response.json({ clip: toClipDTO(updated) }, { status: 201 });
}

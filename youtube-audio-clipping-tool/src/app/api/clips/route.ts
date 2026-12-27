import fs from "node:fs";
import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { clips, tracks } from "@/db/schema";
import { toClipDTO } from "@/lib/dto";
import { probe } from "@/lib/media";
import { trackFile } from "@/lib/store";
import { createClipForTrack } from "@/lib/clips";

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
  if (track.status !== "ready" && track.status !== "completed") {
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

  try {
    const created = await createClipForTrack({
      trackId,
      startMs,
      endMs,
      title: rawTitle || undefined,
      fadeInMs,
      fadeOutMs,
      gainDb,
      normalized,
      bitrateKbps,
    });
    return Response.json({ clip: toClipDTO(created) }, { status: 201 });
  } catch (err) {
    const message = err instanceof Error ? err.message : "The clip could not be created.";
    return Response.json({ error: message }, { status: 500 });
  }
}

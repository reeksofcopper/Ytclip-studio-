import fs from "node:fs";
import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { clips, tracks } from "@/db/schema";
import { toTrackDTO } from "@/lib/dto";
import { getJob, reconcileStale, startTrackJob } from "@/lib/jobs";
import { parseSource } from "@/lib/source";
import { ensureDirs, trackFile } from "@/lib/store";

export const dynamic = "force-dynamic";

export async function GET() {
  ensureDirs();
  const [trackRows, clipRows] = await Promise.all([
    db.select().from(tracks).orderBy(desc(tracks.createdAt)).limit(100),
    db.select().from(clips).orderBy(desc(clips.createdAt)).limit(1000),
  ]);
  await reconcileStale(trackRows);

  const counts = new Map<number, number>();
  for (const clip of clipRows) {
    counts.set(clip.trackId, (counts.get(clip.trackId) ?? 0) + 1);
  }

  return Response.json({
    tracks: trackRows.map((track) =>
      toTrackDTO(
        track,
        getJob(track.id),
        counts.get(track.id) ?? 0,
      ),
    ),
  });
}

export async function POST(request: Request) {
  ensureDirs();
  let body: { url?: unknown; auto?: unknown };
  try {
    body = (await request.json()) as { url?: unknown; auto?: unknown };
  } catch {
    return Response.json({ error: "Invalid request body." }, { status: 400 });
  }

  const rawUrl = typeof body.url === "string" ? body.url : "";
  const auto = body.auto === true;
  if (!rawUrl.trim()) {
    return Response.json({ error: "Paste a YouTube link first." }, { status: 400 });
  }

  const source = parseSource(rawUrl);
  if (source.kind === "unsupported") {
    return Response.json({ error: source.reason }, { status: 400 });
  }

  // Reuse an already-converted (or in-flight) download for the same video.
  // This stops duplicate processing when Android delivers the same share intent twice.
  if (source.kind === "youtube" && source.videoId) {
    const existing = await db
      .select()
      .from(tracks)
      .where(eq(tracks.videoId, source.videoId))
      .orderBy(desc(tracks.createdAt))
      .limit(1);
    const match = existing[0];
    if (match) {
      if (
        ["queued", "fetching", "downloading", "converting", "transcribing", "diarizing", "clipping", "uploading"].includes(
          match.status,
        )
      ) {
        return Response.json(
          { track: toTrackDTO(match, getJob(match.id), 0), reused: true, inFlight: true },
          { status: 200 },
        );
      }
      if (
        (match.status === "ready" || match.status === "completed") &&
        fs.existsSync(trackFile(match.id))
      ) {
        return Response.json({ track: toTrackDTO(match, undefined, 0), reused: true });
      }
    }
  }

  const [created] = await db
    .insert(tracks)
    .values({
      sourceUrl: source.url,
      source: source.kind,
      videoId: source.kind === "youtube" ? source.videoId : null,
      title: "Fetching source…",
      status: "queued",
      stage: "queued",
      progress: 0,
    })
    .returning();

  startTrackJob(created.id, source, { auto });

  return Response.json({ track: toTrackDTO(created, getJob(created.id), 0), reused: false }, { status: 201 });
}


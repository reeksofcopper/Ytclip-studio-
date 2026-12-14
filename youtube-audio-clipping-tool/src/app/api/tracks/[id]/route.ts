import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { clips, tracks } from "@/db/schema";
import { toTrackDTO, toClipDTO } from "@/lib/dto";
import { getJob } from "@/lib/jobs";
import { clipFile, removeQuietly, trackFile } from "@/lib/store";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

async function loadTrack(id: number) {
  const rows = await db.select().from(tracks).where(eq(tracks.id, id)).limit(1);
  return rows[0] ?? null;
}

export async function GET(_request: Request, ctx: Ctx) {
  const { id: rawId } = await ctx.params;
  const id = Number(rawId);
  if (!Number.isInteger(id) || id <= 0) {
    return Response.json({ error: "Unknown track." }, { status: 404 });
  }
  const track = await loadTrack(id);
  if (!track) return Response.json({ error: "Unknown track." }, { status: 404 });

  const clipRows = await db
    .select()
    .from(clips)
    .where(eq(clips.trackId, id))
    .orderBy(desc(clips.createdAt));

  return Response.json({
    track: toTrackDTO(track, getJob(id), clipRows.length),
    clips: clipRows.map(toClipDTO),
  });
}

export async function DELETE(_request: Request, ctx: Ctx) {
  const { id: rawId } = await ctx.params;
  const id = Number(rawId);
  if (!Number.isInteger(id) || id <= 0) {
    return Response.json({ error: "Unknown track." }, { status: 404 });
  }
  const track = await loadTrack(id);
  if (!track) return Response.json({ error: "Unknown track." }, { status: 404 });

  const clipRows = await db.select().from(clips).where(eq(clips.trackId, id));
  for (const clip of clipRows) removeQuietly(clipFile(clip.id));

  removeQuietly(trackFile(id));
  await db.delete(tracks).where(eq(tracks.id, id));

  return Response.json({ ok: true });
}


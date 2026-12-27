import { eq } from "drizzle-orm";
import { db } from "@/db";
import { tracks } from "@/db/schema";
import { corsPreflight, streamFile } from "@/lib/streamFile";
import { trackFile } from "@/lib/store";
import fs from "node:fs";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export function OPTIONS() {
  return corsPreflight();
}

export async function GET(request: Request, ctx: Ctx) {
  const { id: rawId } = await ctx.params;
  const id = Number(rawId);
  if (!Number.isInteger(id) || id <= 0) {
    return new Response("Unknown track", { status: 404 });
  }
  const rows = await db.select().from(tracks).where(eq(tracks.id, id)).limit(1);
  const track = rows[0];
  const file = trackFile(id);
  const audioReady = track && ["ready", "completed", "transcribing", "diarizing", "clipping", "uploading"].includes(track.status);
  if (!track || !audioReady || !fs.existsSync(file)) {
    return new Response("Audio is not ready yet", { status: 404 });
  }

  const wantsDownload = new URL(request.url).searchParams.get("download");
  return streamFile(request, file, {
    contentType: "audio/mpeg",
    downloadName: wantsDownload
      ? `${String(track.id).padStart(3, "0")}-${(track.title || "audio").slice(0, 60)}.mp3`
      : undefined,
  });
}

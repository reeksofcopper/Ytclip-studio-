import { eq } from "drizzle-orm";
import { db } from "@/db";
import { clips } from "@/db/schema";
import { corsPreflight, streamFile } from "@/lib/streamFile";
import { clipFile } from "@/lib/store";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export function OPTIONS() {
  return corsPreflight();
}

export async function GET(request: Request, ctx: Ctx) {
  const { id: rawId } = await ctx.params;
  const id = Number(rawId);
  if (!Number.isInteger(id) || id <= 0) {
    return new Response("Unknown clip", { status: 404 });
  }
  const rows = await db.select().from(clips).where(eq(clips.id, id)).limit(1);
  const clip = rows[0];
  if (!clip) return new Response("Unknown clip", { status: 404 });

  const wantsDownload = new URL(request.url).searchParams.get("download");
  return streamFile(request, clipFile(id), {
    contentType: "audio/mpeg",
    downloadName: wantsDownload ? `${clip.title.slice(0, 60)}.mp3` : undefined,
  });
}

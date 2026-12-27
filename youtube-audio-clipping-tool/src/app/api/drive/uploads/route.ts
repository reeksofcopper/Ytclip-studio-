import { eq } from "drizzle-orm";
import { db, dbReady } from "@/db";
import { driveUploads } from "@/db/schema";

export const dynamic = "force-dynamic";

/** List recorded Drive upload attempts, newest last. ?trackId=<id> to filter. */
export async function GET(request: Request) {
  await dbReady();
  const param = new URL(request.url).searchParams.get("trackId");
  const trackId = param ? Number(param) : null;
  const rows = trackId && Number.isInteger(trackId)
    ? await db.select().from(driveUploads).where(eq(driveUploads.trackId, trackId)).orderBy(driveUploads.createdAt)
    : await db.select().from(driveUploads).orderBy(driveUploads.createdAt).limit(200);
  return Response.json({
    uploads: rows.map((row) => ({
      id: row.id,
      trackId: row.trackId,
      clipId: row.clipId,
      kind: row.kind,
      name: row.name,
      status: row.status,
      webViewLink: row.webViewLink,
      bytes: row.bytes,
      error: row.error,
      createdAt: row.createdAt.toISOString(),
    })),
  });
}

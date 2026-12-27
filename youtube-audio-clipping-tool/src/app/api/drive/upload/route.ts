import { bundlePayload } from "@/lib/payloads";
import { uploadSingleClip, uploadTrackPackage } from "@/lib/driveUploadService";
import { db, dbReady } from "@/db";
import { tracks } from "@/db/schema";
import { ensureDirs } from "@/lib/store";
import { eq } from "drizzle-orm";
import {
  getDriveAccessToken,
  resolveRootFolder,
  ensureFolderPath,
  uploadBufferToDrive,
  sanitizeFolderName,
} from "@/lib/drive";

export const dynamic = "force-dynamic";
export const maxDuration = 600;

/**
 * Upload server-side to the connected Google Drive.
 * No Google credentials are accepted from the client anymore — the server
 * uses the stored OAuth refresh token.
 *
 * Body: { kind: "package" | "clip" | "bundle", id?: number }
 *  - package: audio + clips + metadata + transcript for the track id
 *  - clip:    a single clip id
 *  - bundle:  a ZIP of the track's clips (plus source when includeSource)
 */
export async function POST(request: Request) {
  ensureDirs();
  await dbReady();
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ error: "Invalid request body." }, { status: 400 });
  }

  const kind = typeof body.kind === "string" ? body.kind : "package";
  const id = Number(body.id);
  if (!Number.isInteger(id) || id <= 0) {
    return Response.json({ error: "Nothing selected to upload." }, { status: 400 });
  }

  try {
    if (kind === "clip") {
      const item = await uploadSingleClip(id);
      return Response.json({ ok: item.status !== "failed", items: [item] });
    }

    if (kind === "bundle") {
      const payload = await bundlePayload(id, body.includeSource === true);
      if (!payload) {
        return Response.json({ error: "Nothing to bundle yet — create a clip first." }, { status: 404 });
      }
      const trackRows = await db.select().from(tracks).where(eq(tracks.id, id)).limit(1);
      const track = trackRows[0];
      const accessToken = await getDriveAccessToken();
      const root = await resolveRootFolder(accessToken);
      const base = await ensureFolderPath(accessToken, root.id, [
        sanitizeFolderName(track?.channel ?? "Unknown channel", "Unknown channel"),
        sanitizeFolderName(track?.title ?? `Track ${id}`, `Track ${id}`),
      ]);
      const result = await uploadBufferToDrive({
        accessToken,
        name: payload.name,
        mimeType: payload.mimeType,
        data: payload.data,
        folderId: base,
      });
      return Response.json({
        ok: true,
        items: [
          { kind: "bundle", name: result.file.name, status: result.skipped ? "skipped" : "uploaded", bytes: payload.data.length, webViewLink: result.file.webViewLink },
        ],
      });
    }

    // Default: the full package.
    const summary = await uploadTrackPackage(id);
    return Response.json({ ok: summary.failed === 0, ...summary });
  } catch (err) {
    const message = err instanceof Error ? err.message : "The upload to Drive failed.";
    const status = /not connected|not configured/i.test(message) ? 503 : 400;
    return Response.json({ ok: false, error: message }, { status });
  }
}

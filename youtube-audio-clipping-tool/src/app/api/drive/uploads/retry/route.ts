import { uploadTrackPackage } from "@/lib/driveUploadService";
import { ensureDirs } from "@/lib/store";

export const dynamic = "force-dynamic";
export const maxDuration = 600;

/**
 * Re-attempt everything that has no successful upload record for a track.
 * Completed uploads are skipped internally, so retrying is always safe.
 */
export async function POST(request: Request) {
  ensureDirs();
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ error: "Invalid request body." }, { status: 400 });
  }
  const trackId = Number(body.trackId);
  if (!Number.isInteger(trackId) || trackId <= 0) {
    return Response.json({ error: "Unknown track." }, { status: 400 });
  }
  try {
    const summary = await uploadTrackPackage(trackId);
    return Response.json({ ok: summary.failed === 0, ...summary });
  } catch (err) {
    const message = err instanceof Error ? err.message : "The retry failed.";
    const status = /not connected|not configured/i.test(message) ? 503 : 400;
    return Response.json({ ok: false, error: message }, { status });
  }
}

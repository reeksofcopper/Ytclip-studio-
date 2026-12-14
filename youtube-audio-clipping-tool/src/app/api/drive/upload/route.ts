import { resolveAccessToken, uploadToDrive, type DriveCredentials } from "@/lib/drive";
import { bundlePayload, clipPayload, trackPayload, type Payload } from "@/lib/payloads";
import { ensureDirs } from "@/lib/store";

export const dynamic = "force-dynamic";

type Body = DriveCredentials & {
  kind?: string;
  id?: number | string;
  includeSource?: boolean;
  folderId?: string;
};

/**
 * Push a clip, the source MP3, or a ZIP bundle straight into Google Drive.
 * The caller's Google credentials are used for this one request and are never
 * stored server-side.
 */
export async function POST(request: Request) {
  ensureDirs();
  let body: Body;
  try {
    body = (await request.json()) as Body;
  } catch {
    return Response.json({ error: "Invalid request body." }, { status: 400 });
  }

  const kind = body.kind ?? "clip";
  const id = Number(body.id);
  if (!Number.isInteger(id) || id <= 0) {
    return Response.json({ error: "Nothing selected to upload." }, { status: 400 });
  }

  let payload: Payload | null = null;
  if (kind === "clip") payload = await clipPayload(id);
  else if (kind === "track") payload = await trackPayload(id);
  else if (kind === "bundle") payload = await bundlePayload(id, body.includeSource === true);
  else return Response.json({ error: "Unknown upload kind." }, { status: 400 });

  if (!payload) {
    return Response.json(
      { error: "That file is not on disk any more — rebuild it first." },
      { status: 404 },
    );
  }

  try {
    const accessToken = await resolveAccessToken({
      accessToken: body.accessToken,
      clientId: body.clientId,
      clientSecret: body.clientSecret,
      refreshToken: body.refreshToken,
    });
    const file = await uploadToDrive({
      accessToken,
      name: payload.name,
      mimeType: payload.mimeType,
      data: payload.data,
      folderId: body.folderId,
    });
    return Response.json({ ok: true, file, bytes: payload.data.length });
  } catch (err) {
    return Response.json(
      { ok: false, error: err instanceof Error ? err.message : "The upload to Drive failed." },
      { status: 400 },
    );
  }
}

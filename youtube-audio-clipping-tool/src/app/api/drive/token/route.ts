import { probeDrive, resolveAccessToken, type DriveCredentials } from "@/lib/drive";

export const dynamic = "force-dynamic";

/**
 * Validate Google credentials before anything is uploaded.
 * Accepts either a short-lived access token or a refresh-token triple.
 */
export async function POST(request: Request) {
  let body: Partial<DriveCredentials>;
  try {
    body = (await request.json()) as Partial<DriveCredentials>;
  } catch {
    return Response.json({ error: "Invalid request body." }, { status: 400 });
  }

  try {
    const token = await resolveAccessToken({
      accessToken: body.accessToken,
      clientId: body.clientId,
      clientSecret: body.clientSecret,
      refreshToken: body.refreshToken,
    });
    const account = await probeDrive(token);
    return Response.json({
      ok: true,
      account: account.email ?? account.name ?? "Google account connected",
    });
  } catch (err) {
    return Response.json(
      { ok: false, error: err instanceof Error ? err.message : "Could not reach Google Drive." },
      { status: 400 },
    );
  }
}

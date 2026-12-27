import { buildAuthUrl, isDriveOAuthConfigured, requestOrigin } from "@/lib/driveAuth";
import { randomBytes } from "node:crypto";

export const dynamic = "force-dynamic";

/** Start the server-side OAuth flow. The browser is redirected to Google. */
export async function GET(request: Request) {
  if (!isDriveOAuthConfigured()) {
    return Response.json(
      {
        error:
          "Google Drive is not configured on the server yet. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET — see README → Google Drive setup.",
      },
      { status: 503 },
    );
  }
  const origin = requestOrigin(request);
  const state = randomBytes(16).toString("hex");
  return Response.redirect(buildAuthUrl(origin, state), 302);
}

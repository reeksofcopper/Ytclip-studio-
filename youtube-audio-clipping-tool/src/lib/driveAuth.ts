/**
 * OAuth 2.0 helpers for the server-side "Connect Google Drive" flow.
 * Client ID/secret come exclusively from environment variables.
 */
import { probeDrive } from "./drive";
import { getSetting, setSetting } from "./settings";

export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";

export function driveOAuthConfig(): { clientId: string; clientSecret: string } {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    throw new Error(
      "GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET are not configured on the server. See README → Google Drive setup.",
    );
  }
  return { clientId, clientSecret };
}

export function isDriveOAuthConfigured(): boolean {
  return Boolean(process.env.GOOGLE_CLIENT_ID?.trim() && process.env.GOOGLE_CLIENT_SECRET?.trim());
}

export function redirectUri(origin: string): string {
  return `${origin.replace(/\/+$/, "")}/api/drive/callback`;
}

export function requestOrigin(request: Request): string {
  const url = new URL(request.url);
  const proto = request.headers.get("x-forwarded-proto") ?? url.protocol.replace(":", "");
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? url.host;
  return `${proto}://${host}`;
}

/** Build the Google consent URL. `state` binds the flow to a random nonce. */
export function buildAuthUrl(origin: string, state: string): string {
  const { clientId } = driveOAuthConfig();
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri(origin),
    response_type: "code",
    scope: DRIVE_SCOPE,
    access_type: "offline",
    prompt: "consent", // always return a refresh token
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

/** Exchange the authorization code for tokens and persist them server-side. */
export async function exchangeCodeAndStore(
  code: string,
  origin: string,
): Promise<{ email: string | null; displayName: string | null }> {
  const { clientId, clientSecret } = driveOAuthConfig();
  const body = new URLSearchParams({
    code,
    client_id: clientId,
    client_secret: clientSecret,
    redirect_uri: redirectUri(origin),
    grant_type: "authorization_code",
  });
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
  });
  const json = (await res.json().catch(() => null)) as {
    access_token?: string;
    refresh_token?: string;
    error?: string;
    error_description?: string;
  } | null;
  if (!res.ok || !json?.access_token) {
    throw new Error(
      json?.error_description || json?.error || `Google rejected the authorization code (HTTP ${res.status}).`,
    );
  }
  if (!json.refresh_token) {
    throw new Error(
      "Google did not return a refresh token. Remove the app's access at https://myaccount.google.com/permissions and connect again.",
    );
  }
  const account = await probeDrive(json.access_token).catch(() => ({ email: undefined, name: undefined }));
  await setSetting("drive.refreshToken", json.refresh_token);
  if (account.email) await setSetting("drive.email", account.email);
  if (account.name) await setSetting("drive.displayName", account.name);
  return { email: account.email ?? null, displayName: account.name ?? null };
}

export async function hasStoredRefreshToken(): Promise<boolean> {
  return Boolean(await getSetting("drive.refreshToken"));
}

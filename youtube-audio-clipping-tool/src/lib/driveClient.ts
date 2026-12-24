/**
 * Client-side Google Drive helper.
 *
 * Credentials are kept in sessionStorage for this browser tab only and are
 * attached to the single request that performs the upload. This is a temporary
 * compatibility flow, not a substitute for a server-side OAuth authorization flow.
 */

const STORAGE_KEY = "ytclip.drive.v1";

export type DriveCreds = {
  accessToken: string;
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  folderId: string;
};

export const EMPTY_CREDS: DriveCreds = {
  accessToken: "",
  clientId: "",
  clientSecret: "",
  refreshToken: "",
  folderId: "",
};

export function loadCreds(): DriveCreds {
  if (typeof window === "undefined") return EMPTY_CREDS;
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return EMPTY_CREDS;
    return { ...EMPTY_CREDS, ...(JSON.parse(raw) as Partial<DriveCreds>) };
  } catch {
    return EMPTY_CREDS;
  }
}

export function saveCreds(creds: DriveCreds): void {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(creds));
  } catch {
    /* private mode */
  }
}

/** Enough credentials to attempt an upload? */
export function hasCreds(creds: DriveCreds): boolean {
  const t = creds.accessToken.trim();
  if (t) return true;
  return Boolean(
    creds.clientId.trim() && creds.clientSecret.trim() && creds.refreshToken.trim(),
  );
}

export function credentialBody(creds: DriveCreds) {
  return {
    accessToken: creds.accessToken.trim() || undefined,
    clientId: creds.clientId.trim() || undefined,
    clientSecret: creds.clientSecret.trim() || undefined,
    refreshToken: creds.refreshToken.trim() || undefined,
    folderId: creds.folderId.trim() || undefined,
  };
}

export type DriveUploadKind = "clip" | "track" | "bundle";

export type DriveUploadResult = {
  name: string;
  webViewLink: string;
  bytes: number;
};

/** POST the payload kind to the server, which pushes it to Google Drive. */
export async function uploadToDrive(
  creds: DriveCreds,
  kind: DriveUploadKind,
  id: number,
  extra: { includeSource?: boolean } = {},
): Promise<DriveUploadResult> {
  const res = await fetch("/api/drive/upload", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...credentialBody(creds), kind, id, ...extra }),
  });
  const data = (await res.json().catch(() => null)) as {
    ok?: boolean;
    error?: string;
    file?: { name: string; webViewLink: string };
    bytes?: number;
  } | null;

  if (!res.ok || !data?.ok || !data.file) {
    throw new Error(data?.error ?? "The upload to Google Drive failed.");
  }
  return {
    name: data.file.name,
    webViewLink: data.file.webViewLink,
    bytes: data.bytes ?? 0,
  };
}

/** Validate credentials against Google before wiring them into the UI. */
export async function verifyCreds(creds: DriveCreds): Promise<{ account: string }> {
  const res = await fetch("/api/drive/token", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(credentialBody(creds)),
  });
  const data = (await res.json().catch(() => null)) as {
    ok?: boolean;
    account?: string;
    error?: string;
  } | null;
  if (!res.ok || !data?.ok) {
    throw new Error(data?.error ?? "Google rejected those credentials.");
  }
  return { account: data.account ?? "Google account connected" };
}

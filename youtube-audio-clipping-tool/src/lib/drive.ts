/**
 * Server-side Google Drive integration.
 *
 * OAuth 2.0 with offline access. The long-lived refresh token is stored in
 * the app database (app_settings) and never leaves the server. Access tokens
 * are refreshed on demand. Uploads use multipart for small files and the
 * resumable protocol for large ones, with safe retries on transient errors.
 *
 * Deduplication: before uploading we look for an existing file with the same
 * name in the target folder. If the byte size matches, the upload is skipped
 * and the existing file is reported. Otherwise a " (n)" suffix is used — existing
 * files are never overwritten.
 */
import { getSetting, setSetting, getDriveSettings } from "./settings";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const UPLOAD_URL = "https://www.googleapis.com/upload/drive/v3/files";
const FILES_URL = "https://www.googleapis.com/drive/v3/files";
const ABOUT_URL = "https://www.googleapis.com/drive/v3/about?fields=user(emailAddress,displayName)";
const MULTIPART_LIMIT = 5 * 1024 * 1024;
const FOLDER_MIME = "application/vnd.google-apps.folder";
const MAX_ATTEMPTS = 3;

export type DriveFile = {
  id: string;
  name: string;
  webViewLink: string;
  size?: number;
};

type GoogleErrorBody = {
  error?: { message?: string; status?: string; errors?: Array<{ reason?: string }> };
  error_description?: string;
};

async function describeError(res: Response, fallback: string): Promise<string> {
  const body = (await res.json().catch(() => null)) as GoogleErrorBody | null;
  const message =
    body?.error?.message ||
    body?.error_description ||
    (body?.error?.errors?.[0]?.reason ?? "") ||
    fallback;
  return `${message} (HTTP ${res.status})`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Retry a fetch-like operation on network errors and 5xx responses. */
async function withRetry<T>(
  label: string,
  fn: () => Promise<Response>,
): Promise<Response> {
  let lastError: unknown = null;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const res = await fn();
      if (res.status >= 500 && attempt < MAX_ATTEMPTS) {
        await sleep(400 * attempt * attempt);
        continue;
      }
      return res;
    } catch (err) {
      lastError = err;
      if (attempt < MAX_ATTEMPTS) await sleep(400 * attempt * attempt);
    }
  }
  throw new Error(
    `${label} failed after ${MAX_ATTEMPTS} attempts: ${
      lastError instanceof Error ? lastError.message : String(lastError ?? "unknown error")
    }`,
  );
}

/** Exchange the stored refresh token for a short-lived access token. */
export async function getDriveAccessToken(): Promise<string> {
  const refreshToken = await getSetting("drive.refreshToken");
  if (!refreshToken) {
    throw new Error("Google Drive is not connected. Open Settings and connect your account first.");
  }
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    throw new Error(
      "GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET are not set on the server. See the setup guide.",
    );
  }

  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: refreshToken,
    grant_type: "refresh_token",
  });
  const res = await withRetry("Token refresh", () =>
    fetch(TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
    }),
  );
  const json = (await res.json().catch(() => null)) as {
    access_token?: string;
    expires_in?: number;
    error_description?: string;
    error?: string;
  } | null;
  if (!res.ok || !json?.access_token) {
    const detail = json?.error_description || json?.error || `HTTP ${res.status}`;
    if (json?.error === "invalid_grant") {
      throw new Error(
        "Google rejected the refresh token — the authorization was revoked or expired. Reconnect Google Drive in Settings.",
      );
    }
    throw new Error(`Could not refresh the Google access token: ${detail}`);
  }
  return json.access_token;
}

/** Report which Google account is connected. */
export async function probeDrive(accessToken: string): Promise<{ email?: string; name?: string }> {
  const res = await fetch(ABOUT_URL, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!res.ok) {
    throw new Error(await describeError(res, "The access token was rejected by Google Drive."));
  }
  const json = (await res.json().catch(() => null)) as {
    user?: { emailAddress?: string; displayName?: string };
  } | null;
  return { email: json?.user?.emailAddress, name: json?.user?.displayName };
}

function driveQuery(parts: string[]): string {
  return encodeURIComponent(parts.join(" and "));
}

function escapeQueryValue(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

/** Find a folder (or file) by exact name inside a parent. */
export async function findInDrive(
  accessToken: string,
  name: string,
  parentId: string | null,
  mimeType?: string,
): Promise<DriveFile | null> {
  const parts = [`name='${escapeQueryValue(name)}'`, "trashed=false"];
  parts.push(`'${parentId ?? "root"}' in parents`);
  if (mimeType) parts.push(`mimeType='${mimeType}'`);
  const res = await withRetry("Drive search", () =>
    fetch(
      `${FILES_URL}?q=${driveQuery(parts)}&fields=files(id,name,webViewLink,size,mimeType)&pageSize=1&supportsAllDrives=true&includeItemsFromAllDrives=true`,
      { headers: { Authorization: `Bearer ${accessToken}` } },
    ),
  );
  if (!res.ok) throw new Error(await describeError(res, "Could not search Drive."));
  const json = (await res.json()) as {
    files?: Array<{ id: string; name: string; webViewLink?: string; size?: string }>;
  };
  const file = json.files?.[0];
  if (!file) return null;
  return {
    id: file.id,
    name: file.name,
    webViewLink: file.webViewLink ?? `https://drive.google.com/file/d/${file.id}/view`,
    size: file.size ? Number(file.size) : undefined,
  };
}

/** Find or create a folder. */
export async function ensureFolder(
  accessToken: string,
  name: string,
  parentId: string | null,
): Promise<DriveFile> {
  const existing = await findInDrive(accessToken, name, parentId, FOLDER_MIME);
  if (existing) return existing;
  const res = await withRetry("Create folder", () =>
    fetch(`${FILES_URL}?supportsAllDrives=true&fields=id,name,webViewLink`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "content-type": "application/json; charset=UTF-8",
      },
      body: JSON.stringify({
        name,
        mimeType: FOLDER_MIME,
        ...(parentId ? { parents: [parentId] } : {}),
      }),
    }),
  );
  if (!res.ok) throw new Error(await describeError(res, `Could not create the "${name}" folder.`));
  const json = (await res.json()) as { id?: string; name?: string; webViewLink?: string };
  if (!json.id) throw new Error("Drive returned no folder id.");
  return {
    id: json.id,
    name: json.name ?? name,
    webViewLink: json.webViewLink ?? `https://drive.google.com/drive/folders/${json.id}`,
  };
}

/**
 * Resolve the upload root. Uses the user-selected destination folder when one
 * is configured, otherwise ensures the root folder (default "YT Clipper") at
 * the top of Drive. Returns the root folder id.
 */
export async function resolveRootFolder(accessToken: string): Promise<{ id: string; name: string }> {
  const settings = await getDriveSettings();
  if (settings.destinationFolderId?.trim()) {
    return {
      id: settings.destinationFolderId.trim(),
      name: settings.destinationFolderName?.trim() || "Destination folder",
    };
  }
  const rootName = settings.rootFolderName?.trim() || "YT Clipper";
  const root = await ensureFolder(accessToken, rootName, null);
  if (root.id !== (await getSetting("drive.rootFolderId"))) {
    await setSetting("drive.rootFolderId", root.id);
  }
  return { id: root.id, name: root.name };
}

export function sanitizeFolderName(input: string, fallback: string): string {
  const cleaned = input
    .replace(/[\\/:*?"<>|]+/g, "-")
    .replace(/[\u0000-\u001f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
  return cleaned || fallback;
}

/** Ensure "<root>/<...segments>" exists; returns the leaf folder id. */
export async function ensureFolderPath(
  accessToken: string,
  rootId: string,
  segments: string[],
): Promise<string> {
  let parent = rootId;
  for (const raw of segments) {
    const name = sanitizeFolderName(raw, "Untitled");
    const folder = await ensureFolder(accessToken, name, parent);
    parent = folder.id;
  }
  return parent;
}

/** Pick a name that does not collide inside the target folder. */
async function uniqueFileName(
  accessToken: string,
  parentId: string,
  desiredName: string,
): Promise<string> {
  const dot = desiredName.lastIndexOf(".");
  const base = dot > 0 ? desiredName.slice(0, dot) : desiredName;
  const ext = dot > 0 ? desiredName.slice(dot) : "";
  let candidate = desiredName;
  for (let n = 2; n < 100; n += 1) {
    const existing = await findInDrive(accessToken, candidate, parentId);
    if (!existing) return candidate;
    candidate = `${base} (${n})${ext}`;
  }
  return `${base} (${Date.now()})${ext}`;
}

export type UploadResult = {
  file: DriveFile;
  /** true when an identical file already existed and nothing was uploaded */
  skipped: boolean;
};

function asBody(data: Buffer): Uint8Array<ArrayBuffer> {
  return new Uint8Array(data.buffer as ArrayBuffer, data.byteOffset, data.byteLength);
}

function buildMultipartBody(metadata: Record<string, unknown>, mimeType: string, data: Buffer) {
  const boundary = `ytclip-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  const head = Buffer.from(
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n` +
      `--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`,
    "utf8",
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`, "utf8");
  return { boundary, body: Buffer.concat([head, data, tail]) };
}

/** Upload a buffer to a folder. Dedupes identical files; never overwrites. */
export async function uploadBufferToDrive(input: {
  accessToken: string;
  name: string;
  mimeType: string;
  data: Buffer;
  folderId: string;
}): Promise<UploadResult> {
  const existing = await findInDrive(input.accessToken, input.name, input.folderId);
  if (existing && existing.size !== undefined && existing.size === input.data.length) {
    return { file: existing, skipped: true };
  }
  const name = existing ? await uniqueFileName(input.accessToken, input.folderId, input.name) : input.name;

  const metadata: Record<string, unknown> = {
    name,
    mimeType: input.mimeType,
    parents: [input.folderId],
  };
  const fields = "id,name,webViewLink,size";
  const auth = { Authorization: `Bearer ${input.accessToken}` };

  const parseFile = (json: { id?: string; name?: string; webViewLink?: string; size?: string }) => {
    if (!json.id) throw new Error("Drive returned no file id.");
    return {
      id: json.id,
      name: json.name ?? name,
      webViewLink: json.webViewLink ?? `https://drive.google.com/file/d/${json.id}/view`,
      size: json.size ? Number(json.size) : input.data.length,
    } satisfies DriveFile;
  };

  if (input.data.length <= MULTIPART_LIMIT) {
    const { boundary, body } = buildMultipartBody(metadata, input.mimeType, input.data);
    const res = await withRetry("Drive upload", () =>
      fetch(`${UPLOAD_URL}?uploadType=multipart&supportsAllDrives=true&fields=${fields}`, {
        method: "POST",
        headers: { ...auth, "content-type": `multipart/related; boundary=${boundary}` },
        body: asBody(body),
      }),
    );
    if (!res.ok) throw new Error(await describeError(res, "Drive refused the upload."));
    return { file: parseFile((await res.json()) as never), skipped: false };
  }

  // Resumable protocol for large files.
  const init = await withRetry("Start resumable upload", () =>
    fetch(`${UPLOAD_URL}?uploadType=resumable&supportsAllDrives=true&fields=${fields}`, {
      method: "POST",
      headers: {
        ...auth,
        "content-type": "application/json; charset=UTF-8",
        "x-upload-content-type": input.mimeType,
        "x-upload-content-length": String(input.data.length),
      },
      body: JSON.stringify(metadata),
    }),
  );
  if (!init.ok) throw new Error(await describeError(init, "Could not start a resumable upload."));
  const location = init.headers.get("location");
  if (!location) throw new Error("Drive did not return an upload session.");

  const put = await withRetry("Resumable upload", () =>
    fetch(location, {
      method: "PUT",
      headers: {
        "content-type": input.mimeType,
        "content-range": `bytes 0-${input.data.length - 1}/${input.data.length}`,
        "content-length": String(input.data.length),
      },
      body: asBody(input.data),
    }),
  );
  if (!put.ok) throw new Error(await describeError(put, "The upload to Drive failed."));
  return { file: parseFile((await put.json()) as never), skipped: false };
}

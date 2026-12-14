const TOKEN_URL = "https://oauth2.googleapis.com/token";
const UPLOAD_URL = "https://www.googleapis.com/upload/drive/v3/files";
const ABOUT_URL = "https://www.googleapis.com/drive/v3/about?fields=user(emailAddress,displayName)";
const MULTIPART_LIMIT = 5 * 1024 * 1024; // Google recommends multipart only for small files

export type DriveCredentials = {
  accessToken?: string;
  clientId?: string;
  clientSecret?: string;
  refreshToken?: string;
};

export type DriveFile = {
  id: string;
  name: string;
  webViewLink: string;
};

type GoogleErrorBody = {
  error?: { message?: string; status?: string; errors?: Array<{ reason?: string }> };
  error_description?: string;
};

// Access tokens are cached per-credential-pair for the lifetime Google gave us.
// Nothing is persisted to disk — credentials live in the caller's browser.
const tokenCache = new Map<string, { token: string; expiresAt: number }>();

function cacheKey(input: string): string {
  let hash = 5381;
  for (let i = 0; i < input.length; i += 1) {
    hash = ((hash << 5) + hash + input.charCodeAt(i)) >>> 0;
  }
  return hash.toString(36);
}

async function describeError(res: Response, fallback: string): Promise<string> {
  const body = (await res.json().catch(() => null)) as GoogleErrorBody | null;
  const message =
    body?.error?.message ||
    body?.error_description ||
    (body?.error?.errors?.[0]?.reason ?? "") ||
    fallback;
  return `${message} (HTTP ${res.status})`;
}

/** Resolve a usable access token from whatever the caller supplied. */
export async function resolveAccessToken(creds: DriveCredentials): Promise<string> {
  const direct = creds.accessToken?.trim();
  if (direct) return direct;

  const { clientId, clientSecret, refreshToken } = creds;
  if (!clientId?.trim() || !clientSecret?.trim() || !refreshToken?.trim()) {
    throw new Error(
      "Missing Google credentials — add an access token, or a client id, client secret and refresh token.",
    );
  }

  const key = cacheKey(`${clientId}|${refreshToken}`);
  const cached = tokenCache.get(key);
  if (cached && cached.expiresAt > Date.now() + 60_000) return cached.token;

  const body = new URLSearchParams({
    client_id: clientId.trim(),
    client_secret: clientSecret.trim(),
    refresh_token: refreshToken.trim(),
    grant_type: "refresh_token",
  });

  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
  });
  const json = (await res.json().catch(() => null)) as {
    access_token?: string;
    expires_in?: number;
    error_description?: string;
    error?: string;
  } | null;

  if (!res.ok || !json?.access_token) {
    throw new Error(
      json?.error_description ||
        json?.error ||
        `Google rejected the refresh token (HTTP ${res.status}).`,
    );
  }

  const expiresIn = Number(json.expires_in ?? 3600);
  tokenCache.set(key, { token: json.access_token, expiresAt: Date.now() + expiresIn * 1000 });
  return json.access_token;
}

/** Verify the token actually has Drive scope and report which account it belongs to. */
export async function probeDrive(accessToken: string): Promise<{ email?: string; name?: string }> {
  const res = await fetch(ABOUT_URL, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    throw new Error(await describeError(res, "The access token was rejected by Google Drive."));
  }
  const json = (await res.json().catch(() => null)) as {
    user?: { emailAddress?: string; displayName?: string };
  } | null;
  return { email: json?.user?.emailAddress, name: json?.user?.displayName };
}

type UploadInput = {
  accessToken: string;
  name: string;
  mimeType: string;
  data: Buffer;
  folderId?: string;
};

/** Zero-copy view of a Buffer that fetch() accepts as a body. */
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

/** Upload a buffer to Google Drive and return its file id + link. */
export async function uploadToDrive(input: UploadInput): Promise<DriveFile> {
  const metadata: Record<string, unknown> = { name: input.name, mimeType: input.mimeType };
  if (input.folderId?.trim()) metadata.parents = [input.folderId.trim()];

  const fields = "id,name,webViewLink";
  const auth = { Authorization: `Bearer ${input.accessToken}` };

  if (input.data.length <= MULTIPART_LIMIT) {
    const { boundary, body } = buildMultipartBody(metadata, input.mimeType, input.data);
    const res = await fetch(
      `${UPLOAD_URL}?uploadType=multipart&supportsAllDrives=true&fields=${fields}`,
      {
        method: "POST",
        headers: {
          ...auth,
          "content-type": `multipart/related; boundary=${boundary}`,
        },
        body: asBody(body),
      },
    );
    if (!res.ok) throw new Error(await describeError(res, "Drive refused the upload."));
    const json = (await res.json()) as { id?: string; name?: string; webViewLink?: string };
    if (!json.id) throw new Error("Drive returned no file id.");
    return {
      id: json.id,
      name: json.name ?? input.name,
      webViewLink: json.webViewLink ?? `https://drive.google.com/file/d/${json.id}/view`,
    };
  }

  // Larger files: resumable upload (single full-body PUT for our sizes).
  const init = await fetch(
    `${UPLOAD_URL}?uploadType=resumable&supportsAllDrives=true&fields=${fields}`,
    {
      method: "POST",
      headers: {
        ...auth,
        "content-type": "application/json; charset=UTF-8",
        "x-upload-content-type": input.mimeType,
        "x-upload-content-length": String(input.data.length),
      },
      body: JSON.stringify(metadata),
    },
  );
  if (!init.ok) throw new Error(await describeError(init, "Could not start a resumable upload."));
  const location = init.headers.get("location");
  if (!location) throw new Error("Drive did not return an upload session.");

  const put = await fetch(location, {
    method: "PUT",
    headers: {
      "content-type": input.mimeType,
      "content-range": `bytes 0-${input.data.length - 1}/${input.data.length}`,
      "content-length": String(input.data.length),
    },
    body: asBody(input.data),
  });
  if (!put.ok) throw new Error(await describeError(put, "The upload to Drive failed."));
  const json = (await put.json()) as { id?: string; name?: string; webViewLink?: string };
  if (!json.id) throw new Error("Drive returned no file id.");
  return {
    id: json.id,
    name: json.name ?? input.name,
    webViewLink: json.webViewLink ?? `https://drive.google.com/file/d/${json.id}/view`,
  };
}

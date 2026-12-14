import fs from "node:fs";
import { Readable } from "node:stream";

function nodeToWeb(stream: fs.ReadStream): ReadableStream<Uint8Array> {
  return Readable.toWeb(stream) as unknown as ReadableStream<Uint8Array>;
}

/**
 * RFC 6266 + RFC 5987: an ASCII fallback for old clients and a percent-encoded
 * UTF-8 name so em dashes / accents survive the download (Chrome, Drive, curl).
 */
export function contentDisposition(filename: string): string {
  const clean = filename.replace(/[\u0000-\u001f\u007f"\\/]+/g, "").trim() || "download";
  const ascii = clean.replace(/[^\x20-\x7e]/g, "_").replace(/[;]+/g, "_") || "download";
  const encoded = encodeURIComponent(clean).replace(
    /['()*]/g,
    (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase(),
  );
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

/** CORS so external uploaders / the Drive web app can pull the file directly. */
export const CORS_HEADERS: Record<string, string> = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, HEAD, OPTIONS",
  "access-control-allow-headers": "Range, Content-Type",
  "access-control-expose-headers":
    "Content-Length, Content-Range, Accept-Ranges, Content-Disposition",
};

/** Preflight response for cross-origin audio requests. */
export function corsPreflight(): Response {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export type StreamOptions = {
  contentType?: string;
  downloadName?: string;
};

/** Serve a file with HTTP range support so <audio> seeking works. */
export function streamFile(req: Request, file: string, options: StreamOptions = {}): Response {
  let stat: fs.Stats;
  try {
    stat = fs.statSync(file);
  } catch {
    return new Response("Not found", { status: 404 });
  }

  const total = stat.size;
  const contentType = options.contentType ?? "audio/mpeg";
  const headers: Record<string, string> = {
    ...CORS_HEADERS,
    "content-type": contentType,
    "accept-ranges": "bytes",
    "cache-control": "private, max-age=600",
  };
  if (options.downloadName) {
    headers["content-disposition"] = contentDisposition(options.downloadName);
  }

  const rangeHeader = req.headers.get("range");
  if (rangeHeader) {
    const match = /bytes=(\d*)-(\d*)/.exec(rangeHeader);
    if (!match) {
      return new Response(null, {
        status: 416,
        headers: { ...headers, "content-range": `bytes */${total}` },
      });
    }
    const start = match[1] === "" ? 0 : Number(match[1]);
    const requestedEnd = match[2] === "" ? total - 1 : Number(match[2]);
    const end = Math.min(Number.isFinite(requestedEnd) ? requestedEnd : total - 1, total - 1);
    if (!Number.isFinite(start) || start < 0 || start > end) {
      return new Response(null, {
        status: 416,
        headers: { ...headers, "content-range": `bytes */${total}` },
      });
    }
    const stream = fs.createReadStream(file, { start, end });
    return new Response(nodeToWeb(stream), {
      status: 206,
      headers: {
        ...headers,
        "content-range": `bytes ${start}-${end}/${total}`,
        "content-length": String(end - start + 1),
      },
    });
  }

  return new Response(nodeToWeb(fs.createReadStream(file)), {
    status: 200,
    headers: { ...headers, "content-length": String(total) },
  });
}

const YOUTUBE_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "youtu.be",
  "www.youtu.be",
  "youtube-nocookie.com",
  "www.youtube-nocookie.com",
]);

const AUDIO_EXT = /\.(mp3|m4a|aac|ogg|opus|wav|flac|webm|mp4|wma)(\?|$)/i;

export type ParsedSource =
  | { kind: "youtube"; url: string; videoId: string | null }
  | { kind: "direct"; url: string }
  | { kind: "unsupported"; url: string; reason: string };

/** Classify a user-supplied link into a youtube / direct-media / invalid source. */
export function parseSource(raw: string): ParsedSource {
  const trimmed = raw.trim();
  if (!trimmed) return { kind: "unsupported", url: "", reason: "Enter a link first." };

  let withScheme = trimmed;
  if (!/^https?:\/\//i.test(withScheme)) {
    if (/^[a-z0-9-]+(\.[a-z0-9-]+)+\//i.test(withScheme)) {
      withScheme = `https://${withScheme}`;
    } else if (/^[\w-]{11}$/.test(withScheme)) {
      withScheme = `https://www.youtube.com/watch?v=${withScheme}`;
    } else {
      return { kind: "unsupported", url: trimmed, reason: "That does not look like a valid link." };
    }
  }

  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    return { kind: "unsupported", url: trimmed, reason: "That URL could not be parsed." };
  }

  if (!/^https?:$/.test(parsed.protocol)) {
    return { kind: "unsupported", url: trimmed, reason: "Only http(s) links are supported." };
  }

  // Self-hosted escape hatch for testing against sources on your own network.
  // Never enable this on a publicly reachable deployment.
  const allowPrivate =
    process.env.YTC_ALLOW_PRIVATE_SOURCES === "1" && process.env.NODE_ENV !== "production";
  const host = parsed.hostname.toLowerCase();
  if (
    !allowPrivate &&
    (host === "localhost" ||
    host === "0.0.0.0" ||
    host.endsWith(".local") ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
      host === "metadata.google.internal")
  ) {
    return { kind: "unsupported", url: trimmed, reason: "Private / local addresses are blocked." };
  }

  if (YOUTUBE_HOSTS.has(host)) {
    let videoId: string | null = null;
    if (host.endsWith("youtu.be")) {
      videoId = parsed.pathname.split("/").filter(Boolean)[0] ?? null;
    } else if (parsed.pathname === "/watch") {
      videoId = parsed.searchParams.get("v");
    } else if (parsed.pathname.startsWith("/shorts/") || parsed.pathname.startsWith("/live/")) {
      videoId = parsed.pathname.split("/").filter(Boolean)[1] ?? null;
    } else if (parsed.pathname.startsWith("/embed/")) {
      videoId = parsed.pathname.split("/").filter(Boolean)[1] ?? null;
    }
    if (videoId && !/^[\w-]{6,20}$/.test(videoId)) videoId = null;
    return { kind: "youtube", url: parsed.toString(), videoId };
  }

  if (AUDIO_EXT.test(parsed.pathname) || AUDIO_EXT.test(parsed.toString())) {
    return { kind: "direct", url: parsed.toString() };
  }

  return {
    kind: "unsupported",
    url: trimmed,
    reason: "Only YouTube links or direct audio file links are supported.",
  };
}

/** Keep filenames filesystem-safe and short. */
export function slugify(input: string, max = 60): string {
  const slug = input
    .normalize("NFKD")
    .replace(/[^\w\s.-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .slice(0, max);
  return slug || "clip";
}

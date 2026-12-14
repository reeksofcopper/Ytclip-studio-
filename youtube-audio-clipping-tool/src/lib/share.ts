/**
 * One-tap sharing of a finished MP3.
 *
 * Uses the Web Share API Level 2 (`navigator.share` with `files`), which opens
 * the OS share sheet — on Android that sheet contains "Save to Drive", on iOS it
 * contains the Google Drive app, and on desktop Chrome it offers the system share
 * targets. No Google credentials, no setup, one tap.
 */

const MIME = "audio/mpeg";

export function supportsFileShare(): boolean {
  if (typeof navigator === "undefined") return false;
  if (typeof navigator.share !== "function") return false;
  if (typeof navigator.canShare !== "function") return false;
  return true;
}

/** Does the current browser accept an audio file in a share payload? */
export async function canShareAudio(): Promise<boolean> {
  if (!supportsFileShare()) return false;
  try {
    const probe = new File([new Uint8Array([0, 0, 0, 0])], "probe.mp3", { type: MIME });
    return navigator.canShare({ files: [probe] });
  } catch {
    return false;
  }
}

export async function fetchAsFile(url: string, filename: string): Promise<File> {
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error("Could not read the MP3 from the server.");
  const blob = await res.blob();
  return new File([blob], filename, { type: MIME, lastModified: Date.now() });
}

/**
 * `navigator.share` needs the browser's transient user activation, which can
 * expire while a multi-megabyte MP3 downloads. Kicking the fetch off on
 * `pointerdown` means the file is already in memory by the time `click` fires,
 * so the share happens inside the activation window.
 */
const inflight = new Map<string, Promise<File>>();

export function prefetchAudio(url: string, filename: string): void {
  if (inflight.has(url)) return;
  const promise = fetchAsFile(url, filename).catch((err) => {
    inflight.delete(url); // allow a retry on the next tap
    throw err;
  });
  inflight.set(url, promise);
}

function consumePrefetch(url: string, filename: string): Promise<File> {
  const existing = inflight.get(url);
  if (existing) {
    inflight.delete(url);
    return existing;
  }
  return fetchAsFile(url, filename);
}

export type ShareOutcome =
  | { status: "shared" }
  | { status: "cancelled" }
  | { status: "unsupported" }
  | { status: "error"; message: string };

/** Fetch the MP3 and hand it to the OS share sheet. */
export async function shareAudio(url: string, filename: string): Promise<ShareOutcome> {
  if (!supportsFileShare()) return { status: "unsupported" };

  let file: File;
  try {
    file = await consumePrefetch(url, filename);
  } catch (err) {
    return { status: "error", message: err instanceof Error ? err.message : "Download failed." };
  }

  try {
    if (!navigator.canShare({ files: [file] })) return { status: "unsupported" };
    await navigator.share({ files: [file], title: filename, text: filename });
    return { status: "shared" };
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      return { status: "cancelled" }; // they closed the sheet on purpose
    }
    if (err instanceof DOMException && err.name === "NotAllowedError") {
      return {
        status: "error",
        message:
          "The browser blocked the share sheet — tap Share directly (it has to be triggered by your own tap).",
      };
    }
    return {
      status: "error",
      message: err instanceof Error ? err.message : "The share sheet could not be opened.",
    };
  }
}

/** Sanitise a title into a safe .mp3 filename. */
export function audioFileName(title: string, fallback = "clip"): string {
  const base = title
    .replace(/[\\/:*?"<>|]+/g, "-")
    .replace(/[\u0000-\u001f]/g, "")
    .trim()
    .slice(0, 80);
  return `${base || fallback}.mp3`;
}

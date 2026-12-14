import path from "node:path";
import fs from "node:fs";

type BinName = "yt-dlp" | "ffmpeg" | "ffprobe";

const ENV_KEYS: Record<BinName, string | undefined> = {
  "yt-dlp": process.env.YTDLP_PATH,
  ffmpeg: process.env.FFMPEG_PATH,
  ffprobe: process.env.FFPROBE_PATH,
};

function candidates(name: BinName): string[] {
  const envValue = ENV_KEYS[name];
  const fromCwd = [
    path.join(process.cwd(), "vendor", "bin", name),
    path.join(process.cwd(), "..", "vendor", "bin", name),
  ];
  const list = envValue ? [envValue, ...fromCwd] : fromCwd;
  // Final fallback: rely on PATH lookup by bare name.
  list.push(name);
  return list;
}

const cache = new Map<BinName, string>();

/**
 * Resolve an absolute path to a vendored media binary.
 * Falls back to a bare executable name (PATH lookup) when the vendored
 * binary is missing so the app still works if ffmpeg/yt-dlp are installed
 * system-wide.
 */
export function bin(name: BinName): string {
  const cached = cache.get(name);
  if (cached) return cached;

  for (const candidate of candidates(name)) {
    try {
      if (candidate === name) break; // bare name, nothing to stat
      if (fs.existsSync(candidate)) {
        cache.set(name, candidate);
        return candidate;
      }
    } catch {
      // ignore and try next candidate
    }
  }
  cache.set(name, name);
  return name;
}

export type ToolStatus = {
  ytDlp: { path: string; ok: boolean; version?: string };
  ffmpeg: { path: string; ok: boolean; version?: string };
  ffprobe: { path: string; ok: boolean; version?: string };
};

export async function toolStatus(): Promise<ToolStatus> {
  const { run } = await import("./media");
  const entries = await Promise.all(
    (["yt-dlp", "ffmpeg", "ffprobe"] as const).map(async (name) => {
      const resolved = bin(name);
      const args = name === "yt-dlp" ? ["--version"] : ["-version"];
      const res = await run(resolved, args, { timeout: 15_000 });
      const version = res.ok
        ? (res.stdout.split("\n")[0] ?? "").trim() || undefined
        : undefined;
      return [name, { path: resolved, ok: res.ok, version }] as const;
    }),
  );
  return {
    ytDlp: entries[0][1],
    ffmpeg: entries[1][1],
    ffprobe: entries[2][1],
  };
}

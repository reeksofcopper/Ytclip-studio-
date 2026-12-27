#!/usr/bin/env node
/**
 * Copies the ffmpeg/ffprobe binaries installed via npm (@ffmpeg-installer/ffmpeg,
 * ffprobe-static) into vendor/bin/, where the app looks for them. Run yt-dlp
 * yourself (`python3 -m pip install yt-dlp` then copy the `yt-dlp` entry point
 * into vendor/bin/ or add it to PATH), or set YTDLP_PATH.
 */
const fs = require("node:fs");
const path = require("node:path");

const root = process.cwd();
const targetDir = path.join(root, "vendor", "bin");
fs.mkdirSync(targetDir, { recursive: true });

const copies = [];
try {
  const ffmpeg = require("@ffmpeg-installer/ffmpeg");
  copies.push([ffmpeg.path, "ffmpeg"]);
} catch {
  console.warn("! @ffmpeg-installer/ffmpeg not installed, skipping ffmpeg");
}
try {
  const ffprobe = require("ffprobe-static");
  copies.push([ffprobe.path, "ffprobe"]);
} catch {
  console.warn("! ffprobe-static not installed, skipping ffprobe");
}

for (const [from, name] of copies) {
  const to = path.join(targetDir, name);
  fs.copyFileSync(from, to);
  fs.chmodSync(to, 0o755);
  console.log(`vendored ${name} -> ${path.relative(root, to)}`);
}
console.log("Done. Make sure yt-dlp is on PATH or in vendor/bin.");

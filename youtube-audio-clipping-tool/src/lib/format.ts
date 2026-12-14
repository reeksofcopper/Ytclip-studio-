function pad(n: number, size = 2): string {
  return String(Math.floor(n)).padStart(size, "0");
}

/** 83.456 -> "1:23.456" (or "0:05.0" style). */
export function formatClock(seconds: number, withMs = true): string {
  const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  // Round once, from whole milliseconds — rounding the fractional part
  // separately could carry into a bogus ".1000" field.
  const totalMs = Math.round(safe * 1000);
  const ms = totalMs % 1000;
  const totalSec = Math.floor(totalMs / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const base = h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
  return withMs ? `${base}.${pad(ms, 3)}` : base;
}

/** Short human duration, e.g. "3:12" or "1:04:55". */
export function formatDuration(seconds: number): string {
  return formatClock(seconds, false);
}

/** Accepts "1:23.45", "1:23", "83.45", "83" -> seconds. */
export function parseClock(input: string): number | null {
  const raw = input.trim();
  if (!raw) return null;
  const match = /^(\d+):([0-5]?\d)(?:[.:](\d{1,3}))?$/.exec(raw);
  if (match) {
    const minutes = Number(match[1]);
    const seconds = Number(match[2]);
    const fracRaw = match[3] ?? "";
    const frac = Number(fracRaw) / Math.pow(10, fracRaw.length || 1);
    return minutes * 60 + seconds + frac;
  }
  if (/^\d+(?:\.\d{1,3})?$/.test(raw)) {
    return Number(raw);
  }
  return null;
}

export function formatBytes(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return "—";
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value >= 10 || unit === 0 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}

export function formatRelative(iso: string): string {
  const then = new Date(iso).getTime();
  if (!Number.isFinite(then)) return "";
  const diff = Date.now() - then;
  const minutes = Math.round(diff / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(then).toLocaleDateString();
}

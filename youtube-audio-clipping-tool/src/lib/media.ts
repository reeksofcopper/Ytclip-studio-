import { spawn } from "node:child_process";

export type RunResult = {
  ok: boolean;
  code: number;
  stdout: string;
  stderr: string;
};

export type RunOptions = {
  timeout?: number;
  onStdoutLine?: (line: string) => void;
  onStderrLine?: (line: string) => void;
};

/** Spawn a binary and collect its output. */
export function run(
  command: string,
  args: string[],
  options: RunOptions = {},
): Promise<RunResult> {
  const { timeout = 600_000, onStdoutLine, onStderrLine } = options;

  return new Promise((resolve) => {
    const child = spawn(command, args, {
      env: { ...process.env, LC_ALL: "C" },
    });

    let stdout = "";
    let stderr = "";
    let outBuf = "";
    let errBuf = "";

    const handleLine = (isErr: boolean, chunk: string) => {
      const target = isErr ? onStderrLine : onStdoutLine;
      if (!target) return;
      const combined = (isErr ? errBuf : outBuf) + chunk;
      const parts = combined.split("\n");
      // keep the trailing partial line in the buffer
      if (isErr) errBuf = parts.pop() ?? "";
      else outBuf = parts.pop() ?? "";
      for (const line of parts) {
        const trimmed = line.replace(/\r/g, "").trim();
        if (trimmed) target(trimmed);
      }
    };

    let finished = false;
    let timer: NodeJS.Timeout | undefined;
    if (timeout > 0) {
      timer = setTimeout(() => {
        try {
          child.kill("SIGKILL");
        } catch {
          /* noop */
        }
      }, timeout);
    }

    child.stdout?.on("data", (chunk: Buffer) => {
      const text = chunk.toString();
      stdout += text;
      handleLine(false, text);
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      const text = chunk.toString();
      stderr += text;
      handleLine(true, text);
    });

    const finish = (code: number) => {
      if (finished) return; // "error" and "close" can both fire — resolve once
      finished = true;
      if (timer) clearTimeout(timer);
      // flush the leftover buffers
      for (const [isErr, rest] of [
        [false, outBuf],
        [true, errBuf],
      ] as const) {
        const trimmed = rest.replace(/\r/g, "").trim();
        if (trimmed) {
          const target = isErr ? onStderrLine : onStdoutLine;
          target?.(trimmed);
        }
      }
      resolve({ ok: code === 0, code, stdout, stderr });
    };

    child.on("error", (err) => {
      stderr += `\n${String(err)}`;
      finish(-1);
    });
    child.on("close", (code) => finish(code ?? -1));
  });
}

export type ProbeResult = {
  durationSec: number;
  bitrateKbps: number;
  sampleRate: number;
  channels: number;
  formatName: string;
};

/** Probe an audio file with ffprobe. */
export async function probe(file: string): Promise<ProbeResult | null> {
  const { bin } = await import("./bin");
  const out = await run(
    bin("ffprobe"),
    [
      "-v",
      "error",
      "-print_format",
      "json",
      "-show_format",
      "-show_streams",
      file,
    ],
    { timeout: 60_000 },
  );
  if (!out.ok) return null;

  try {
    const json = JSON.parse(out.stdout) as {
      format?: {
        duration?: string;
        bit_rate?: string;
        format_name?: string;
      };
      streams?: Array<{
        codec_type?: string;
        sample_rate?: string;
        channels?: number;
      }>;
    };
    const audio = (json.streams ?? []).find((s) => s.codec_type === "audio");
    const duration = Number(json.format?.duration ?? 0);
    return {
      durationSec: Number.isFinite(duration) ? duration : 0,
      bitrateKbps: Math.round(Number(json.format?.bit_rate ?? 0) / 1000) || 0,
      sampleRate: Number(audio?.sample_rate ?? 0) || 0,
      channels: Number(audio?.channels ?? 0) || 0,
      formatName: json.format?.format_name ?? "",
    };
  } catch {
    return null;
  }
}

export type ClipOptions = {
  file: string;
  outFile: string;
  startSec: number;
  endSec: number;
  fadeInSec?: number;
  fadeOutSec?: number;
  gainDb?: number;
  normalize?: boolean;
  bitrateKbps?: number;
  title?: string;
  artist?: string;
  comment?: string;
};

/** Build the -af filter chain for a clip. */
export function buildFilterChain(opts: {
  durationSec: number;
  fadeInSec: number;
  fadeOutSec: number;
  gainDb: number;
  normalize: boolean;
}): string[] {
  const chain: string[] = [];
  if (opts.fadeInSec > 0.01) {
    chain.push(`afade=t=in:st=0:d=${opts.fadeInSec.toFixed(3)}`);
  }
  if (opts.fadeOutSec > 0.01) {
    const st = Math.max(0, opts.durationSec - opts.fadeOutSec);
    chain.push(`afade=t=out:st=${st.toFixed(3)}:d=${opts.fadeOutSec.toFixed(3)}`);
  }
  if (Math.abs(opts.gainDb) > 0.05) {
    chain.push(`volume=${opts.gainDb.toFixed(2)}dB`);
  }
  if (opts.normalize) {
    chain.push("loudnorm=I=-16:TP=-1.5:LRA=11");
  }
  return chain;
}

/** Cut using decoded source-sample indices, not input-side timestamp seeking.
 * This avoids fast-seek/keyframe and millisecond-rounding offsets. The final MP3
 * is necessarily re-encoded, but its decoded content starts/ends at these samples.
 */
export async function cutClip(opts: ClipOptions): Promise<RunResult> {
  const { bin } = await import("./bin");
  const source = await probe(opts.file);
  if (!source || source.sampleRate <= 0) {
    return {
      ok: false,
      code: -1,
      stdout: "",
      stderr: "Could not determine the source audio sample rate; refusing an imprecise cut.",
    };
  }

  const startSample = Math.max(0, Math.round(opts.startSec * source.sampleRate));
  const endSample = Math.max(startSample + 1, Math.round(opts.endSec * source.sampleRate));
  const sampleCount = endSample - startSample;
  const duration = sampleCount / source.sampleRate;
  const filters = [
    `atrim=start_sample=${startSample}:end_sample=${endSample}`,
    "asetpts=PTS-STARTPTS",
    ...buildFilterChain({
      durationSec: duration,
      fadeInSec: opts.fadeInSec ?? 0,
      fadeOutSec: opts.fadeOutSec ?? 0,
      gainDb: opts.gainDb ?? 0,
      normalize: opts.normalize ?? false,
    }),
  ];

  const channels = source.channels === 1 ? 1 : 2;
  const args = [
    "-y",
    "-v",
    "error",
    "-i",
    opts.file,
    "-map",
    "0:a:0",
    "-vn",
    "-sn",
    "-dn",
    "-af",
    filters.join(","),
    "-map_metadata",
    "-1",
    "-codec:a",
    "libmp3lame",
    "-b:a",
    `${opts.bitrateKbps ?? 192}k`,
    "-ar",
    String(source.sampleRate),
    "-ac",
    String(channels),
    "-write_xing",
    "1",
    "-write_id3v1",
    "1",
    "-id3v2_version",
    "3",
  ];
  if (opts.title) args.push("-metadata", `title=${opts.title}`);
  if (opts.artist) args.push("-metadata", `artist=${opts.artist}`);
  if (opts.comment) args.push("-metadata", `comment=${opts.comment}`);
  args.push(opts.outFile);

  return run(bin("ffmpeg"), args, { timeout: 300_000 });
}

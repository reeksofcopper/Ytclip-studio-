#!/usr/bin/env python3
"""Optional faster-whisper transcription.

Usage: transcribe.py AUDIO_FILE OUTPUT_BASE WHISPER_MODEL
Writes OUTPUT_BASE.json (segments with timestamps) and OUTPUT_BASE.txt (plain text).
Exits non-zero with a message on stderr when the optional dependency is missing.
"""
from __future__ import annotations
import json
import sys


def main() -> int:
    if len(sys.argv) != 4:
        print("Usage: transcribe.py AUDIO_FILE OUTPUT_BASE WHISPER_MODEL", file=sys.stderr)
        return 2
    audio_path, output_base, model_name = sys.argv[1], sys.argv[2], sys.argv[3]
    try:
        from faster_whisper import WhisperModel
    except Exception:
        print(
            "faster-whisper is not installed. Install it with: python -m pip install faster-whisper",
            file=sys.stderr,
        )
        return 3
    try:
        model = WhisperModel(model_name, device="auto", compute_type="auto")
        segments, info = model.transcribe(audio_path, vad_filter=True)
        payload_segments = []
        text_parts = []
        for seg in segments:
            text = seg.text.strip()
            if not text:
                continue
            payload_segments.append(
                {"start": round(float(seg.start), 3), "end": round(float(seg.end), 3), "text": text}
            )
            text_parts.append(text)
        payload = {
            "engine": f"faster-whisper/{model_name}",
            "language": getattr(info, "language", None),
            "segments": payload_segments,
        }
        with open(output_base + ".json", "w", encoding="utf-8") as fh:
            json.dump(payload, fh, ensure_ascii=False, indent=2)
        with open(output_base + ".txt", "w", encoding="utf-8") as fh:
            fh.write("\n".join(text_parts) + ("\n" if text_parts else ""))
        print(f"Transcribed {len(payload_segments)} segments (language={payload['language']}).")
        return 0
    except Exception as exc:  # model download failures, OOM, etc.
        print(f"Transcription failed: {type(exc).__name__}: {exc}", file=sys.stderr)
        return 4


if __name__ == "__main__":
    raise SystemExit(main())

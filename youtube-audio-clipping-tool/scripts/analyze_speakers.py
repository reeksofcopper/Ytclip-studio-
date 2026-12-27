#!/usr/bin/env python3
"""Run local pyannote Community-1 diarization and emit machine-readable JSON."""
from __future__ import annotations
import json
import os
import sys


def main() -> int:
    if len(sys.argv) != 2:
        print("Usage: analyze_speakers.py AUDIO_FILE", file=sys.stderr)
        return 2
    token = os.environ.get("HF_TOKEN", "").strip()
    if not token:
        print("HF_TOKEN is missing. Accept the pyannote Community-1 model terms and set HF_TOKEN.", file=sys.stderr)
        return 3
    audio_path = sys.argv[1]
    if not os.path.isfile(audio_path):
        print("The source audio file does not exist.", file=sys.stderr)
        return 4
    try:
        import torch
        from pyannote.audio import Pipeline
        pipeline = Pipeline.from_pretrained("pyannote/speaker-diarization-community-1", token=token)
        if torch.cuda.is_available():
            pipeline.to(torch.device("cuda"))
        result = pipeline(audio_path)
        annotation = getattr(result, "speaker_diarization", result)
        segments = []
        speakers = set()
        for turn, speaker in annotation:
            start = max(0.0, float(turn.start))
            end = max(start, float(turn.end))
            speaker_id = str(speaker)
            if end - start < 0.15:
                continue
            speakers.add(speaker_id)
            segments.append({"speaker": speaker_id, "start": round(start, 3), "end": round(end, 3)})
        segments.sort(key=lambda item: (item["start"], item["end"]))
        print(json.dumps({"speakers": sorted(speakers), "segments": segments}, ensure_ascii=False))
        return 0
    except Exception as exc:
        print("Diarization failed: " + type(exc).__name__ + ": " + str(exc), file=sys.stderr)
        return 5


if __name__ == "__main__":
    raise SystemExit(main())

#!/usr/bin/env python3
"""Microsoft "Read Aloud" voices (the free online voices of Microsoft Edge)
for the render worker, through the edge-tts package.

Reads a JSON list of parts from stdin (--segments), records each part on its
own, joins them with a short pause and writes one wav file. The length of
every part is printed as JSON on the last line of stdout, as kokoro_tts.py
does, so the video's scenes and captions follow the voice exactly:
  {"durations": [3.21, 5.87, ...]}

This is Microsoft's free online service, used without an account: it can
change or refuse at any time, so the worker falls back to the built-in voice
whenever this script fails.
"""
import argparse
import asyncio
import json
import os
import subprocess
import sys
import tempfile


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--voice", required=True, help="e.g. en-IN-NeerjaNeural")
    parser.add_argument("--speed", type=float, default=1.0)
    parser.add_argument("--out", required=True)
    parser.add_argument("--segments", action="store_true")
    parser.add_argument("--gap", type=float, default=0.28)
    args = parser.parse_args()

    text = sys.stdin.read().strip()
    try:
        parts = [str(p).strip() for p in json.loads(text)] if args.segments else [text]
    except Exception as exc:  # noqa: BLE001
        print(f"edge: the segments are not a JSON list ({exc})", file=sys.stderr)
        return 2
    parts = [p for p in parts if p]
    if not parts:
        print("edge: nothing to speak", file=sys.stderr)
        return 2

    try:
        import edge_tts
        import numpy as np
        import soundfile as sf
    except Exception as exc:  # noqa: BLE001
        print(f"edge: missing dependency ({exc})", file=sys.stderr)
        return 3

    rate = f"{round((args.speed - 1) * 100):+d}%"
    sample_rate = 24000

    async def record(part: str, mp3: str) -> None:
        last = None
        for _ in range(3):
            try:
                await edge_tts.Communicate(part, args.voice, rate=rate).save(mp3)
                if os.path.getsize(mp3) > 0:
                    return
            except Exception as exc:  # noqa: BLE001 - tried again, then reported
                last = exc
            await asyncio.sleep(2)
        raise RuntimeError(f"no audio for a part ({last})")

    try:
        with tempfile.TemporaryDirectory() as tmp:
            chunks = []
            durations = []
            for index, part in enumerate(parts):
                mp3 = os.path.join(tmp, f"{index}.mp3")
                wav = os.path.join(tmp, f"{index}.wav")
                asyncio.run(record(part, mp3))
                subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", mp3, "-ac", "1", "-ar", str(sample_rate), wav], check=True)
                samples, _ = sf.read(wav, dtype="float32")
                last = index == len(parts) - 1
                pause = np.zeros(0 if last else int(sample_rate * args.gap), dtype=np.float32)
                chunks.extend([samples, pause])
                durations.append(round((len(samples) + len(pause)) / sample_rate, 3))
            sf.write(args.out, np.concatenate(chunks), sample_rate)
        if args.segments:
            print(json.dumps({"durations": durations}))
    except Exception as exc:  # noqa: BLE001
        print(f"edge: recording failed ({exc})", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())

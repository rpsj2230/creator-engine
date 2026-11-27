#!/usr/bin/env python3
"""Offline Kokoro text-to-speech for the render worker.

Reads the text to speak from stdin and writes a wav file. Used only in GitHub
Actions (where the model and its deps are installed), never on Vercel.

Deps (installed by the workflow): kokoro-onnx, soundfile, and the model files
kokoro-v1.0.onnx + voices-v1.0.bin.

Usage:
  echo "Hello" | python3 kokoro_tts.py --model k.onnx --voices v.bin \
      --voice af_heart --lang en-us --out out.wav

With --segments, stdin is a JSON list of texts (one per scene). Each is
recorded on its own and joined with a short pause, and the length of every
part is printed as JSON on the last line of stdout, so the video's scenes and
captions can follow the voice exactly:
  {"durations": [3.21, 5.87, ...]}
"""
import argparse
import json
import sys


def resolve_voice(kokoro, spec: str):
    """A voice name, or a blend written as "hf_alpha:0.6+bf_emma:0.4".

    A blend mixes the characters of two or more voices by the given shares
    (the shares are scaled to add up to one).
    """
    if "+" not in spec and ":" not in spec:
        return spec
    import numpy as np

    parts = []
    for piece in spec.split("+"):
        name, _, weight = piece.partition(":")
        parts.append((name.strip(), float(weight) if weight else 1.0))
    total = sum(weight for _, weight in parts) or 1.0
    style = sum(kokoro.get_voice_style(name) * (weight / total) for name, weight in parts)
    return np.asarray(style, dtype=np.float32)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", required=True)
    parser.add_argument("--voices", required=True)
    parser.add_argument("--voice", default="af_heart")
    parser.add_argument("--lang", default="en-us")
    parser.add_argument("--speed", type=float, default=1.0)
    parser.add_argument("--out", required=True)
    parser.add_argument("--segments", action="store_true")
    parser.add_argument("--gap", type=float, default=0.28)
    args = parser.parse_args()

    text = sys.stdin.read().strip()
    if not text:
        print("kokoro: no text on stdin", file=sys.stderr)
        return 2

    segments = None
    if args.segments:
        try:
            segments = [str(part).strip() for part in json.loads(text)]
            segments = [part for part in segments if part]
        except Exception as exc:  # noqa: BLE001
            print(f"kokoro: the segments are not a JSON list ({exc})", file=sys.stderr)
            return 2
        if not segments:
            print("kokoro: no segments to speak", file=sys.stderr)
            return 2

    try:
        from kokoro_onnx import Kokoro
        import soundfile as sf
    except Exception as exc:  # noqa: BLE001 - surface a clear setup error
        print(f"kokoro: missing dependency ({exc})", file=sys.stderr)
        return 3

    try:
        kokoro = Kokoro(args.model, args.voices)
        voice = resolve_voice(kokoro, args.voice)
        if segments is None:
            samples, sample_rate = kokoro.create(text, voice=voice, speed=args.speed, lang=args.lang)
            sf.write(args.out, samples, sample_rate)
            return 0

        import numpy as np

        parts = []
        durations = []
        sample_rate = 24000
        for index, part in enumerate(segments):
            samples, sample_rate = kokoro.create(part, voice=voice, speed=args.speed, lang=args.lang)
            samples = np.asarray(samples, dtype=np.float32)
            last = index == len(segments) - 1
            pause = np.zeros(0 if last else int(sample_rate * args.gap), dtype=np.float32)
            parts.extend([samples, pause])
            durations.append(round((len(samples) + len(pause)) / sample_rate, 3))
        sf.write(args.out, np.concatenate(parts), sample_rate)
        print(json.dumps({"durations": durations}))
    except Exception as exc:  # noqa: BLE001
        print(f"kokoro: synthesis failed ({exc})", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())

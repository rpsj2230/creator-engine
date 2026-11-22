#!/usr/bin/env python3
"""Offline Kokoro text-to-speech for the render worker.

Reads the text to speak from stdin and writes a wav file. Used only in GitHub
Actions (where the model and its deps are installed), never on Vercel.

Deps (installed by the workflow): kokoro-onnx, soundfile, and the model files
kokoro-v1.0.onnx + voices-v1.0.bin.

Usage:
  echo "Hello" | python3 kokoro_tts.py --model k.onnx --voices v.bin \
      --voice af_heart --lang en-us --out out.wav
"""
import argparse
import sys


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", required=True)
    parser.add_argument("--voices", required=True)
    parser.add_argument("--voice", default="af_heart")
    parser.add_argument("--lang", default="en-us")
    parser.add_argument("--speed", type=float, default=1.0)
    parser.add_argument("--out", required=True)
    args = parser.parse_args()

    text = sys.stdin.read().strip()
    if not text:
        print("kokoro: no text on stdin", file=sys.stderr)
        return 2

    try:
        from kokoro_onnx import Kokoro
        import soundfile as sf
    except Exception as exc:  # noqa: BLE001 - surface a clear setup error
        print(f"kokoro: missing dependency ({exc})", file=sys.stderr)
        return 3

    try:
        kokoro = Kokoro(args.model, args.voices)
        samples, sample_rate = kokoro.create(text, voice=args.voice, speed=args.speed, lang=args.lang)
        sf.write(args.out, samples, sample_rate)
    except Exception as exc:  # noqa: BLE001
        print(f"kokoro: synthesis failed ({exc})", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())

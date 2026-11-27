#!/usr/bin/env python3
"""Pocket TTS (Kyutai, open-source) as a second voice engine for the worker.

Reads the text to speak from stdin and writes a wav file. English only.

Deps (installed by the workflow): pocket-tts (CPU PyTorch). The preset voices
need no account. Copying a voice from a recording needs the full model, which
Kyutai shares only after its terms are accepted on Hugging Face: the workflow
passes the owner's token as HF_TOKEN.

Usage:
  echo "Hello" | python3 pocket_voice.py --voice george --out out.wav
  echo '["One.", "Two."]' | python3 pocket_voice.py --voice george --segments --out out.wav
  echo "Hello" | python3 pocket_voice.py --voice /tmp/my-voice.wav --out out.wav

With --segments, stdin is a JSON list of texts (one per scene). Each is
recorded on its own and joined with a short pause, and the length of every
part is printed as JSON on the last line of stdout:
  {"durations": [3.21, 5.87, ...]}
"""
import argparse
import json
import sys


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--voice", default="george")
    parser.add_argument("--out", required=True)
    parser.add_argument("--segments", action="store_true")
    parser.add_argument("--gap", type=float, default=0.28)
    args = parser.parse_args()

    text = sys.stdin.read().strip()
    if not text:
        print("pocket: no text on stdin", file=sys.stderr)
        return 2
    parts = [text]
    if args.segments:
        try:
            parts = [str(part).strip() for part in json.loads(text)]
            parts = [part for part in parts if part]
        except Exception as exc:  # noqa: BLE001
            print(f"pocket: the segments are not a JSON list ({exc})", file=sys.stderr)
            return 2
        if not parts:
            print("pocket: no segments to speak", file=sys.stderr)
            return 2

    try:
        import numpy as np
        import scipy.io.wavfile
        from pocket_tts import TTSModel
    except Exception as exc:  # noqa: BLE001 - surface a clear setup error
        print(f"pocket: missing dependency ({exc})", file=sys.stderr)
        return 3

    try:
        model = TTSModel.load_model()
        # A preset voice by name, or a recording to copy the voice from.
        state = model.get_state_for_audio_prompt(args.voice)
        rate = model.sample_rate
        audio, durations = [], []
        for index, part in enumerate(parts):
            samples = model.generate_audio(state, part).numpy().astype(np.float32)
            pause = np.zeros(0 if index == len(parts) - 1 else int(rate * args.gap), dtype=np.float32)
            audio.extend([samples, pause])
            durations.append(round((len(samples) + len(pause)) / rate, 3))
        joined = np.clip(np.concatenate(audio), -1.0, 1.0)
        scipy.io.wavfile.write(args.out, rate, (joined * 32767).astype(np.int16))
        if args.segments:
            print(json.dumps({"durations": durations}))
    except Exception as exc:  # noqa: BLE001
        print(f"pocket: synthesis failed ({exc})", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())

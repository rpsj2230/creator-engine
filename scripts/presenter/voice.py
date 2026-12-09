#!/usr/bin/env python3
"""The owner's cloned voice (Chatterbox Turbo, MIT), on the CPU. English only.

Reads a JSON list of texts (one per scene) from stdin, speaks each in the voice
of the reference recording, joins them with a short pause and writes a wav.
The length of every part is printed as JSON on the last line of stdout, as
the other voice engines do:
  {"durations": [3.21, 5.87, ...]}

Usage:
  echo '["One.", "Two."]' | python voice.py --models <dir>/chatterbox-turbo --ref ref.wav --out out.wav

The model adds Resemble AI's inaudible watermark (Perth) to what it makes.
"""
import argparse
import contextlib
import json
import re
import sys
import time

GAP = 0.28  # seconds between scenes, as the other engines
JOIN = 0.12  # seconds between the pieces of one long scene
PIECE = 220  # characters the model reads well in one go


def pieces(text):
    """Long scenes are read sentence group by sentence group."""
    sentences = re.split(r"(?<=[.!?])\s+", text.strip())
    out, current = [], ""
    for sentence in sentences:
        if current and len(current) + len(sentence) + 1 > PIECE:
            out.append(current)
            current = sentence
        else:
            current = f"{current} {sentence}".strip()
    if current:
        out.append(current)
    return out


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--models", required=True)
    parser.add_argument("--ref", required=True)
    parser.add_argument("--out", required=True)
    args = parser.parse_args()
    try:
        parts = [str(p).strip() for p in json.loads(sys.stdin.read())]
    except Exception as exc:  # noqa: BLE001
        print(f"cloned voice: the parts are not a JSON list ({exc})", file=sys.stderr)
        return 2
    if not any(parts):
        print("cloned voice: nothing to say", file=sys.stderr)
        return 2

    try:
        import torch
        import torchaudio
        from chatterbox.tts_turbo import ChatterboxTurboTTS
    except Exception as exc:  # noqa: BLE001
        print(f"cloned voice: missing dependency ({exc})", file=sys.stderr)
        return 3

    try:
        started = time.time()
        # The library prints progress on stdout; only the result goes there.
        with contextlib.redirect_stdout(sys.stderr):
            model = ChatterboxTurboTTS.from_local(args.models, device="cpu")
            model.prepare_conditionals(args.ref)
        rate = model.sr
        audio, durations = [], []
        for index, part in enumerate(parts):
            samples = 0
            chunks = pieces(part) if part else []
            for k, piece in enumerate(chunks):
                with contextlib.redirect_stdout(sys.stderr):
                    wav = model.generate(piece).reshape(1, -1)
                audio.append(wav)
                samples += wav.shape[-1]
                if k < len(chunks) - 1:
                    audio.append(torch.zeros(1, int(rate * JOIN)))
                    samples += int(rate * JOIN)
            if index < len(parts) - 1:
                audio.append(torch.zeros(1, int(rate * GAP)))
                samples += int(rate * GAP)
            durations.append(round(max(samples, 1) / rate, 3))
            print(f"  part {index + 1}/{len(parts)} recorded", file=sys.stderr, flush=True)
        joined = torch.cat(audio, dim=-1).clamp(-1, 1)
        torchaudio.save(args.out, joined, rate)
        print(f"cloned voice: {joined.shape[-1] / rate:.1f} s in {time.time() - started:.0f} s", file=sys.stderr)
        print(json.dumps({"durations": durations}))
    except Exception as exc:  # noqa: BLE001
        print(f"cloned voice: recording failed ({exc})", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())

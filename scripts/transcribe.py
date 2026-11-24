#!/usr/bin/env python3
"""Speech recognition for the footage editor, used by the render worker.

Listens to a recording and writes what was said, with the time of every word,
as JSON on stdout. The editor uses it to find pauses, retakes and the parts
worth keeping, and to place captions exactly on the words.

Deps (installed by the workflow): faster-whisper. The model is downloaded once
and cached.

Usage:
  python3 transcribe.py --audio take.wav [--model small] [--language en]

Output:
  {"language": "en", "duration": 56.8, "speech_seconds": 31.2,
   "words": [{"w": "Most", "s": 12.98, "e": 13.21, "p": 0.98}, ...]}
"""
import argparse
import json
import sys


def read_wav(path: str):
    """The recording as the recogniser wants it: 16 kHz, one channel, floats.

    The worker always hands over a 16-bit, 16 kHz, single-channel wav it made
    with FFmpeg, so it is read here directly rather than through a media
    library whose versions change.
    """
    import wave

    import numpy as np

    with wave.open(path, "rb") as wav:
        if wav.getframerate() != 16000 or wav.getnchannels() != 1 or wav.getsampwidth() != 2:
            raise ValueError("the recording must be a 16-bit, 16 kHz, single-channel wav")
        frames = wav.readframes(wav.getnframes())
    return np.frombuffer(frames, dtype=np.int16).astype(np.float32) / 32768.0


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--audio", required=True)
    parser.add_argument("--model", default="small")
    parser.add_argument("--language", default="")
    parser.add_argument("--threads", type=int, default=4)
    args = parser.parse_args()

    try:
        from faster_whisper import WhisperModel
    except Exception as exc:  # noqa: BLE001 - surface a clear setup error
        print(f"transcribe: missing dependency ({exc})", file=sys.stderr)
        return 3

    try:
        audio = read_wav(args.audio)
        model = WhisperModel(args.model, device="cpu", compute_type="int8", cpu_threads=args.threads)
        segments, info = model.transcribe(
            audio,
            language=args.language or None,
            word_timestamps=True,
            # Leave out stretches with no speech, so silence is never "heard" as words.
            vad_filter=True,
            vad_parameters={"min_silence_duration_ms": 350},
            # Each sentence is judged on its own: a retake must not be "corrected"
            # into the sentence before it.
            condition_on_previous_text=False,
            beam_size=5,
        )
        words = []
        for segment in segments:
            for word in segment.words or []:
                text = word.word.strip()
                if text:
                    words.append({"w": text, "s": round(float(word.start), 3), "e": round(float(word.end), 3), "p": round(float(word.probability), 3)})
        speech = sum(max(0.0, w["e"] - w["s"]) for w in words)
        print(json.dumps({"language": info.language, "duration": round(len(audio) / 16000.0, 3), "speech_seconds": round(speech, 3), "words": words}, ensure_ascii=False))
    except Exception as exc:  # noqa: BLE001
        print(f"transcribe: failed ({exc})", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())

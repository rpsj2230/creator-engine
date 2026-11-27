#!/usr/bin/env python3
"""Indus Pocket TTS (Indus Labs, open weights) as the worker's Hindi and Hinglish voice.

One female voice ("Inaya"), trained on spoken Hindi with English words mixed
in. Hindi must be written in Devanagari; English words stay in Latin letters.
It runs on the same package as the second engine (pocket-tts), so nothing
extra is installed for it: only its model files are fetched, at one fixed
revision, and every file is checked against a known checksum before use.

Weights: CC-BY-4.0, Indus Labs, derived from Kyutai's Pocket TTS.
Text normaliser (fetched with the weights): MIT.

Usage:
  python3 indus_voice.py --fetch --model-dir .indus
  echo "नमस्ते" | python3 indus_voice.py --model-dir .indus --out out.wav
  echo '["एक।", "दो।"]' | python3 indus_voice.py --model-dir .indus --segments --out out.wav

With --segments, stdin is a JSON list of texts (one per scene). Each is
recorded on its own and joined with a short pause, and the length of every
part is printed as JSON on the last line of stdout:
  {"durations": [3.21, 5.87, ...]}
"""
import argparse
import hashlib
import json
import os
import sys
import tempfile

REPO = "Indus-Labs/indus-pocket-tts"
REVISION = "39899d3c1dcda47a7ef167cd222419feb86abeb9"
# Every file the voice uses, with the checksum it must have. The normaliser is
# code, so it is never imported unless it is exactly the reviewed version.
FILES = {
    "config.yaml": "8ea0961c227805c6a7f131a695e592cccb5466ede6f7865068692348a525f243",
    "model.safetensors": "b9230a58d35149d88cc7af251374859fbd030fbc47022a1045d0321e8ed01cb5",
    "tokenizer.model": "021f2219302c000196c5ede00061fcb47ce5f45104e8bc713775c279de5b3357",
    "voices/inaya.safetensors": "85e5964df263fb6cf93de881d79dd9a9b05b6e8c2a8350723e7cfee27604530f",
    "normalizer/__init__.py": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    "normalizer/base_normalizer.py": "4e82dff495eaa3c197f08d58972a156a82d561bf6637b3713fcfdf1edc39e644",
    "normalizer/hi_normalizer.py": "1deca04e081ba796ed6f4bee415f0d9fc354fdc14a7af1612ed6bd84e617c270",
}
NORMALISER = [name for name in FILES if name.startswith("normalizer/")]
# Hindi takes more tokens per sentence than English; the model's makers use 80.
MAX_TOKENS = 80


def checksum(path: str) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for block in iter(lambda: handle.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def wrong_files(model_dir: str, names) -> list:
    """The files that are missing or are not the reviewed version."""
    bad = []
    for name in names:
        path = os.path.join(model_dir, name)
        if not os.path.isfile(path) or checksum(path) != FILES[name]:
            bad.append(name)
    return bad


def fetch(model_dir: str) -> int:
    try:
        from huggingface_hub import hf_hub_download
    except Exception as exc:  # noqa: BLE001
        print(f"indus: missing dependency ({exc})", file=sys.stderr)
        return 3
    os.makedirs(model_dir, exist_ok=True)
    for name in wrong_files(model_dir, FILES):
        hf_hub_download(repo_id=REPO, filename=name, revision=REVISION, local_dir=model_dir)
    bad = wrong_files(model_dir, FILES)
    if bad:
        print(f"indus: these files are not the expected version: {', '.join(bad)}", file=sys.stderr)
        return 1
    print(f"indus: {len(FILES)} files ready in {model_dir}")
    return 0


def local_config(model_dir: str) -> str:
    """The model's config names its files as hf://__REPO__/...: point them at this folder."""
    with open(os.path.join(model_dir, "config.yaml"), encoding="utf-8") as handle:
        text = handle.read().replace("hf://__REPO__", os.path.abspath(model_dir))
    fd, path = tempfile.mkstemp(prefix="indus_", suffix=".yaml")
    with os.fdopen(fd, "w", encoding="utf-8") as handle:
        handle.write(text)
    return path


def normaliser(model_dir: str):
    """Spells out numbers, amounts and dates as Hindi words. None when it cannot be trusted."""
    if wrong_files(model_dir, NORMALISER):
        print("indus: the normaliser is not the reviewed version; numbers are read as written", file=sys.stderr)
        return None
    try:
        sys.path.insert(0, os.path.abspath(model_dir))
        from normalizer.base_normalizer import create_normalizer  # type: ignore

        return create_normalizer("hi-IN")
    except Exception as exc:  # noqa: BLE001
        print(f"indus: the normaliser did not load ({exc}); numbers are read as written", file=sys.stderr)
        return None


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--model-dir", required=True)
    parser.add_argument("--fetch", action="store_true")
    parser.add_argument("--out")
    parser.add_argument("--segments", action="store_true")
    parser.add_argument("--gap", type=float, default=0.28)
    parser.add_argument("--full", action="store_true", help="full-precision weights (slower)")
    args = parser.parse_args()

    if args.fetch:
        return fetch(args.model_dir)
    if not args.out:
        print("indus: --out is required", file=sys.stderr)
        return 2

    text = sys.stdin.read().strip()
    if not text:
        print("indus: no text on stdin", file=sys.stderr)
        return 2
    parts = [text]
    if args.segments:
        try:
            parts = [str(part).strip() for part in json.loads(text)]
            parts = [part for part in parts if part]
        except Exception as exc:  # noqa: BLE001
            print(f"indus: the segments are not a JSON list ({exc})", file=sys.stderr)
            return 2
        if not parts:
            print("indus: no segments to speak", file=sys.stderr)
            return 2

    weights = [name for name in FILES if name not in NORMALISER]
    bad = wrong_files(args.model_dir, weights)
    if bad:
        print(f"indus: model files missing or changed: {', '.join(bad)}", file=sys.stderr)
        return 3

    try:
        import numpy as np
        import scipy.io.wavfile
        from pocket_tts.models.tts_model import TTSModel
    except Exception as exc:  # noqa: BLE001 - surface a clear setup error
        print(f"indus: missing dependency ({exc})", file=sys.stderr)
        return 3

    config = None
    try:
        config = local_config(args.model_dir)
        model = TTSModel.load_model(config=config, quantize=not args.full)
        # The published weights carry no audio encoder: only the bundled voice.
        model.has_voice_cloning = False
        state = model.get_state_for_audio_prompt(os.path.join(args.model_dir, "voices", "inaya.safetensors"))
        rate = model.sample_rate
        spell = normaliser(args.model_dir)
        audio, durations = [], []
        for index, part in enumerate(parts):
            spoken = spell.normalize(part) if spell else part
            samples = model.generate_audio(state, spoken, max_tokens=MAX_TOKENS).numpy().astype(np.float32)
            pause = np.zeros(0 if index == len(parts) - 1 else int(rate * args.gap), dtype=np.float32)
            audio.extend([samples, pause])
            durations.append(round((len(samples) + len(pause)) / rate, 3))
        joined = np.clip(np.concatenate(audio), -1.0, 1.0)
        scipy.io.wavfile.write(args.out, rate, (joined * 32767).astype(np.int16))
        if args.segments:
            print(json.dumps({"durations": durations}))
    except Exception as exc:  # noqa: BLE001
        print(f"indus: synthesis failed ({exc})", file=sys.stderr)
        return 1
    finally:
        if config and os.path.exists(config):
            os.unlink(config)
    return 0


if __name__ == "__main__":
    sys.exit(main())

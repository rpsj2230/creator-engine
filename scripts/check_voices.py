#!/usr/bin/env python3
"""Proves that every voice engine on the worker can record, and tells the app.

Run by the render workflow when it is started with "check_voices" ticked (the
System check page has a button for it). Each engine records one short sentence;
the result is printed as a "CHECK ..." line and, when APP_URL and CRON_SECRET
are set, sent to the app so the System check page can show it.

Nothing here is needed for normal runs: it only reports.
"""
import json
import os
import subprocess
import sys
import urllib.request
import wave

PY = sys.executable
HERE = os.path.dirname(os.path.abspath(__file__))
SAY_EN = "Hello. This is a check that the voice can record."
SAY_HI = "नमस्ते, यह आवाज़ की जाँच है।"
OUT = os.environ.get("RUNNER_TEMP") or "/tmp"

KOKORO = ["--model", "kokoro/kokoro-v1.0.onnx", "--voices", "kokoro/voices-v1.0.bin"]
INDUS_DIR = os.environ.get("INDUS_DIR", ".indus")


def seconds(path: str) -> float:
    try:
        with wave.open(path, "rb") as handle:
            return round(handle.getnframes() / float(handle.getframerate()), 2)
    except Exception:  # noqa: BLE001
        return 0.0


def record(name: str, command: list, text: str) -> dict:
    """Runs one engine. A recording shorter than half a second is a failure."""
    out = os.path.join(OUT, f"check-{name}.wav")
    if os.path.exists(out):
        os.unlink(out)
    command = [part.replace("{out}", out) for part in command]
    try:
        run = subprocess.run(command, input=text, capture_output=True, text=True, timeout=600)
        length = seconds(out)
        if run.returncode == 0 and length > 0.5:
            return {"state": "ok", "seconds": length}
        detail = (run.stderr or "").strip().splitlines()[-1][:300] if (run.stderr or "").strip() else f"exit {run.returncode}"
        return {"state": "failed", "detail": detail}
    except Exception as exc:  # noqa: BLE001
        return {"state": "failed", "detail": str(exc)[:300]}


def main() -> int:
    checks = [
        ("kokoro_en", "built-in voice (Kokoro, English)", [PY, f"{HERE}/kokoro_tts.py", *KOKORO, "--voice", "hm_omega", "--lang", "en-gb", "--out", "{out}"], SAY_EN),
        ("kokoro_hi", "built-in voice (Kokoro, Hindi)", [PY, f"{HERE}/kokoro_tts.py", *KOKORO, "--voice", "hm_omega", "--lang", "hi", "--out", "{out}"], SAY_HI),
        # These two are run exactly as the worker runs them for a post: part by part.
        ("pocket", "second engine (Pocket TTS)", [PY, f"{HERE}/pocket_voice.py", "--voice", "george", "--segments", "--out", "{out}"], json.dumps(["Hello.", "This is a check that the voice can record."])),
        ("indus", "Hindi and Hinglish voice (Indus Pocket TTS)", [PY, f"{HERE}/indus_voice.py", "--model-dir", INDUS_DIR, "--segments", "--out", "{out}"], json.dumps(["नमस्ते।", "यह आवाज़ की जाँच है, और payment successful हो गया है।"], ensure_ascii=False)),
        ("piper_en", "safety-net voice (Piper, English)", [PY, "-m", "piper", "-m", "piper-voices/en.onnx", "-f", "{out}"], SAY_EN),
        ("piper_hi", "safety-net voice (Piper, Hindi)", [PY, "-m", "piper", "-m", "piper-voices/hi.onnx", "-f", "{out}"], SAY_HI),
    ]
    engines = {}
    for name, label, command, text in checks:
        result = record(name, command, text)
        engines[name] = result
        print(f"CHECK {label}: {'OK, ' + str(result['seconds']) + ' s' if result['state'] == 'ok' else 'FAILED - ' + result.get('detail', '')}", flush=True)

    # Copying the owner's voice needs the full model, shared only with an
    # account that accepted its terms: the HF_TOKEN secret.
    if os.environ.get("HF_TOKEN"):
        sample = os.path.join(OUT, "check-kokoro_en.wav")
        result = record("own_voice", [PY, f"{HERE}/pocket_voice.py", "--voice", sample, "--out", "{out}"], SAY_EN) if os.path.exists(sample) else {"state": "failed", "detail": "no recording to copy from"}
        if result["state"] == "failed":
            result["detail"] = f"{result.get('detail', '')} (the account behind HF_TOKEN must accept the terms on the kyutai/pocket-tts page)".strip()
        print(f"CHECK copying a voice (needs HF_TOKEN): {'OK, ' + str(result['seconds']) + ' s' if result['state'] == 'ok' else 'FAILED - ' + result.get('detail', '')}", flush=True)
    else:
        result = {"state": "not_set_up"}
        print("CHECK copying a voice: not set up (no HF_TOKEN secret)", flush=True)
    engines["own_voice"] = result

    app, secret = os.environ.get("APP_URL", "").rstrip("/"), os.environ.get("CRON_SECRET", "")
    if app and secret:
        try:
            request = urllib.request.Request(
                f"{app}/api/render/engine-report",
                data=json.dumps({"engines": engines}).encode("utf-8"),
                headers={"Authorization": f"Bearer {secret}", "Content-Type": "application/json", "User-Agent": "creator-engine-github"},
                method="POST",
            )
            with urllib.request.urlopen(request, timeout=30) as reply:
                print(f"The app was told the result (HTTP {reply.status}).")
        except Exception as exc:  # noqa: BLE001 - reporting must not fail the run
            print(f"The app could not be told the result: {exc}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

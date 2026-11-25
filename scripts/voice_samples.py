"""Voice samples for choosing the narrator (see .github/workflows/voice-samples.yml).

Usage: python3 voice_samples.py edge-kokoro|parler OUT_DIR
Each sample is an MP3 named <engine>__<voice>__<language>.mp3; results.json
records what each engine produced or why it failed.
"""
import asyncio
import json
import os
import subprocess
import sys
import time

ENGLISH = (
    "Got a job offer in Singapore? Before you say yes, ask four things: what a normal week "
    "looks like, what rent and food will really cost, who applies for your work pass, and "
    "whether your notice period fits their start date."
)
HINDI = (
    "सिंगापुर से नौकरी का ऑफ़र आया है? हाँ कहने से पहले चार बातें ज़रूर पूछिए: रोज़ का काम कैसा होगा, "
    "किराया और खाना असल में कितना पड़ेगा, वर्क पास कौन बनवाएगा, और आपका नोटिस पीरियड उनकी जॉइनिंग डेट से मेल खाता है या नहीं।"
)

EDGE = [
    ("en-IN-PrabhatNeural", "English"), ("en-IN-NeerjaNeural", "English"),
    ("en-SG-WayneNeural", "English"), ("en-SG-LunaNeural", "English"),
    ("en-US-AndrewMultilingualNeural", "English"), ("en-US-AvaMultilingualNeural", "English"),
    ("hi-IN-MadhurNeural", "Hindi"), ("hi-IN-SwaraNeural", "Hindi"),
]
KOKORO = [("hm_omega", "en-gb", "English"), ("hf_alpha", "en-gb", "English"), ("hm_omega", "hi", "Hindi"), ("hf_alpha", "hi", "Hindi")]
PARLER = [
    ("Thoma", "English"), ("Mary", "English"),
    ("Rohit", "Hindi"), ("Divya", "Hindi"),
]


def to_mp3(src: str, dest: str) -> None:
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", src, "-ac", "1", "-b:a", "96k", dest], check=True)
    if src != dest and os.path.exists(src):
        os.remove(src)


def text_for(language: str) -> str:
    return HINDI if language == "Hindi" else ENGLISH


def edge(out: str, results: list) -> None:
    import edge_tts

    async def one(voice: str, language: str) -> None:
        path = os.path.join(out, f"edge__{voice}__{language}.mp3")
        started = time.time()
        try:
            await edge_tts.Communicate(text_for(language), voice).save(path)
            results.append({"engine": "edge", "voice": voice, "language": language, "file": os.path.basename(path), "seconds": round(time.time() - started, 1)})
        except Exception as error:  # noqa: BLE001 - recorded for the owner
            results.append({"engine": "edge", "voice": voice, "language": language, "error": f"{type(error).__name__}: {error}"[:300]})

    async def run() -> None:
        for voice, language in EDGE:
            await one(voice, language)

    asyncio.run(run())


def kokoro(out: str, results: list) -> None:
    for voice, lang, language in KOKORO:
        wav = os.path.join(out, f"kokoro__{voice}-{lang}__{language}.wav")
        try:
            subprocess.run(
                [sys.executable, "scripts/kokoro_tts.py", "--model", "kokoro/kokoro-v1.0.onnx", "--voices", "kokoro/voices-v1.0.bin", "--voice", voice, "--lang", lang, "--out", wav],
                input=text_for(language), text=True, check=True, capture_output=True,
            )
            mp3 = wav[:-4] + ".mp3"
            to_mp3(wav, mp3)
            results.append({"engine": "kokoro", "voice": f"{voice} ({lang})", "language": language, "file": os.path.basename(mp3)})
        except Exception as error:  # noqa: BLE001
            results.append({"engine": "kokoro", "voice": voice, "language": language, "error": f"{error}"[:300]})


def parler(out: str, results: list) -> None:
    import soundfile as sf
    import torch
    from parler_tts import ParlerTTSForConditionalGeneration
    from transformers import AutoTokenizer

    name = "ai4bharat/indic-parler-tts"
    model = ParlerTTSForConditionalGeneration.from_pretrained(name)
    tokenizer = AutoTokenizer.from_pretrained(name)
    describer = AutoTokenizer.from_pretrained(model.config.text_encoder._name_or_path)
    for speaker, language in PARLER:
        description = f"{speaker} speaks in a warm, clear and natural voice at a moderate pace, with a close-sounding recording and very clear audio, slightly expressive."
        started = time.time()
        try:
            d = describer(description, return_tensors="pt")
            p = tokenizer(text_for(language), return_tensors="pt")
            with torch.no_grad():
                audio = model.generate(input_ids=d.input_ids, attention_mask=d.attention_mask, prompt_input_ids=p.input_ids, prompt_attention_mask=p.attention_mask)
            wav = os.path.join(out, f"parler__{speaker}__{language}.wav")
            sf.write(wav, audio.cpu().numpy().squeeze(), model.config.sampling_rate)
            mp3 = wav[:-4] + ".mp3"
            to_mp3(wav, mp3)
            results.append({"engine": "parler", "voice": speaker, "language": language, "file": os.path.basename(mp3), "seconds": round(time.time() - started, 1)})
        except Exception as error:  # noqa: BLE001
            results.append({"engine": "parler", "voice": speaker, "language": language, "error": f"{type(error).__name__}: {error}"[:300]})


def main() -> int:
    mode, out = sys.argv[1], sys.argv[2]
    os.makedirs(out, exist_ok=True)
    results: list = []
    if mode == "edge-kokoro":
        edge(out, results)
        kokoro(out, results)
        name = "results-edge-kokoro.json"
    else:
        parler(out, results)
        name = "results-parler.json"
    with open(os.path.join(out, name), "w", encoding="utf-8") as f:
        json.dump(results, f, ensure_ascii=False, indent=2)
    print(json.dumps(results, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())

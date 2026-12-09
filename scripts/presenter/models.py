#!/usr/bin/env python3
"""Downloads the presenter's open models: fixed versions, each file checked.

Every file is fetched from a fixed revision (a Hugging Face commit or a GitHub
release) and checked against its SHA-256 before it is used, so a changed or
tampered file stops the run instead of reaching the worker. Nothing here is
the owner's: these are public model weights. Standard library only.

Usage:
  python3 models.py --root <dir> lipsync    # lip-sync, sharpening, face finding
  python3 models.py --root <dir> voice      # the cloned voice
  python3 models.py --root <dir> lipsync voice
  python3 models.py --root <dir> cutout     # the portrait cut-out for covers
                                            # (presenter.py fetches it itself
                                            # when a look is prepared)

Licences: MuseTalk (MIT), sd-vae-ft-mse (MIT), Whisper (MIT), face-parsing
BiSeNet (MIT), ResNet-18 (BSD-3-Clause), facexlib (MIT), Real-ESRGAN
(BSD-3-Clause), Chatterbox Turbo (MIT), BiRefNet portrait (MIT).
"""
import argparse
import hashlib
import os
import sys
import time
import urllib.request

HF = "https://huggingface.co"
MUSETALK = f"{HF}/TMElyralab/MuseTalk/resolve/b32b9e5e6dcb70f4c9206ca35d094a6e9eec5975"
VAE = f"{HF}/stabilityai/sd-vae-ft-mse/resolve/31f26fdeee1355a5c34592e401dd41e45d25a493"
WHISPER = f"{HF}/openai/whisper-tiny/resolve/169d4a4341b33bc18d8881c4b69c2e104e1cc0af"
BISENET = f"{HF}/ManyOtherFunctions/face-parse-bisent/resolve/0073b233a5a3c4b1377d4dbf49245017938a72b5"
FACEXLIB = "https://github.com/xinntao/facexlib/releases/download/v0.1.0"
ESRGAN = "https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.5.0"
CHATTERBOX = f"{HF}/ResembleAI/chatterbox-turbo/resolve/749d1c1a46eb10492095d68fbcf55691ccf137cd"
BIREFNET = f"{HF}/onnx-community/BiRefNet-portrait-ONNX/resolve/dd7167f6a8b54ff7efc29a4c988938d79866464f"

# (path under the root, address, SHA-256)
FILES = {
    "lipsync": [
        ("musetalk/models/musetalkV15/unet.pth", f"{MUSETALK}/musetalkV15/unet.pth", "7ebf6c98c181e20838e4c0054e96e944ac60d5d692cc01db42839fe11b787007"),
        ("musetalk/models/musetalkV15/musetalk.json", f"{MUSETALK}/musetalkV15/musetalk.json", "5b6923aee04d71692e0e9846c471e0a4ea07a4f686d39545e472bd4ba17e1b47"),
        ("musetalk/models/sd-vae/config.json", f"{VAE}/config.json", "92d3dfb746fca211a2c9e019e285f8597412211728dce3c5bcf4eda0f2d62e7e"),
        ("musetalk/models/sd-vae/diffusion_pytorch_model.safetensors", f"{VAE}/diffusion_pytorch_model.safetensors", "a1d993488569e928462932c8c38a0760b874d166399b14414135bd9c42df5815"),
        ("musetalk/models/whisper/config.json", f"{WHISPER}/config.json", "ffdccec4f3211f4c63310f2b7098f309fe70f3952cedc5e4d11e43f5b2379b98"),
        ("musetalk/models/whisper/model.safetensors", f"{WHISPER}/model.safetensors", "7ebd0e69e78190ffe1438491fa05cc1f5c1aa3a4c4db3bc1723adbb551ea2395"),
        ("musetalk/models/whisper/preprocessor_config.json", f"{WHISPER}/preprocessor_config.json", "9b5cd03a36fbb8a627c64d98a5b5b126ead95a77720723944487311f0110b666"),
        ("musetalk/models/face-parse-bisent/79999_iter.pth", f"{BISENET}/79999_iter.pth", "468e13ca13a9b43cc0881a9f99083a430e9c0a38abd935431d1c28ee94b26567"),
        ("musetalk/models/face-parse-bisent/resnet18-5c106cde.pth", f"{BISENET}/resnet18-5c106cde.pth", "5c106cde386e87d4033832f2996f5493238eda96ccf559d1d62760c4de0613f8"),
        ("facexlib/detection_Resnet50_Final.pth", f"{FACEXLIB}/detection_Resnet50_Final.pth", "6d1de9c2944f2ccddca5f5e010ea5ae64a39845a86311af6fdf30841b0a5a16d"),
        ("facexlib/alignment_WFLW_4HG.pth", f"{FACEXLIB}/alignment_WFLW_4HG.pth", "bbfd137307a4c7debd5c283b9b0ce539466cee417ac0a155e184d857f9f2899c"),
        ("esrgan/realesr-general-x4v3.pth", f"{ESRGAN}/realesr-general-x4v3.pth", "8dc7edb9ac80ccdc30c3a5dca6616509367f05fbc184ad95b731f05bece96292"),
        ("esrgan/realesr-general-wdn-x4v3.pth", f"{ESRGAN}/realesr-general-wdn-x4v3.pth", "1641f8c4464b9f097c9fdda5589273713f67cf59f3d909e0bd688f0cee269dca"),
    ],
    # The built-in voice (conds.pt) is not fetched: every recording is made
    # from the owner's own reference, and that file is not a plain tensor file.
    "voice": [
        ("chatterbox-turbo/ve.safetensors", f"{CHATTERBOX}/ve.safetensors", "f0921cab452fa278bc25cd23ffd59d36f816d7dc5181dd1bef9751a7fb61f63c"),
        ("chatterbox-turbo/t3_turbo_v1.safetensors", f"{CHATTERBOX}/t3_turbo_v1.safetensors", "fcf1f8c1d651bb7e3acd69ee5be269b4ac10c02980b7708213d598bc9f7cdf87"),
        ("chatterbox-turbo/s3gen_meanflow.safetensors", f"{CHATTERBOX}/s3gen_meanflow.safetensors", "d65cb687a2ed581ee6cc297e919ffefa63386944f42364ae13b78a594945514f"),
        ("chatterbox-turbo/added_tokens.json", f"{CHATTERBOX}/added_tokens.json", "72e4ab6acb0d9309ac3df4b526ae5fd80a2da5bc5ab7bb02d85096a374f69193"),
        ("chatterbox-turbo/merges.txt", f"{CHATTERBOX}/merges.txt", "1ce1664773c50f3e0cc8842619a93edc4624525b728b188a9e0be33b7726adc5"),
        ("chatterbox-turbo/special_tokens_map.json", f"{CHATTERBOX}/special_tokens_map.json", "92ba8063bf40aa163eadebbfe0de07c2aebe44cf0d4a9e8726580b0781fd2640"),
        ("chatterbox-turbo/tokenizer_config.json", f"{CHATTERBOX}/tokenizer_config.json", "bca16a2ac1ddbd78b8d6228f0031884cc74b6ea54b967d6f6d2ebae9ccde23e6"),
        ("chatterbox-turbo/vocab.json", f"{CHATTERBOX}/vocab.json", "f6bd25a65e4e63ca31360e9fb11c7e4f9a391a78385d640acd814092dd6eee4f"),
    ],
    # About 1 GB, so only a job that prepares a look fetches it.
    "cutout": [
        ("birefnet/portrait.onnx", f"{BIREFNET}/onnx/model.onnx", "1ba1c8ff5a7bbfadc8d8d13fb11d7be793f91f23d9d466549e37a854f6668f99"),
    ],
}


def sha256_of(path):
    digest = hashlib.sha256()
    with open(path, "rb") as fh:
        for block in iter(lambda: fh.read(8 * 1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def fetch(dest, url, expected, tries=3):
    if os.path.exists(dest) and sha256_of(dest) == expected:
        return "kept"
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    part = dest + ".part"
    for attempt in range(1, tries + 1):
        try:
            request = urllib.request.Request(url, headers={"User-Agent": "presenter-models"})
            with urllib.request.urlopen(request, timeout=120) as response, open(part, "wb") as out:
                while True:
                    block = response.read(8 * 1024 * 1024)
                    if not block:
                        break
                    out.write(block)
            got = sha256_of(part)
            if got != expected:
                raise ValueError(f"checksum mismatch (got {got[:12]}, expected {expected[:12]})")
            os.replace(part, dest)
            return "fetched"
        except Exception as exc:  # noqa: BLE001 - retried, then reported
            if os.path.exists(part):
                os.remove(part)
            if attempt == tries:
                raise SystemExit(f"models: {os.path.basename(dest)}: {exc}")
            time.sleep(5 * attempt)
    return "fetched"


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", required=True)
    parser.add_argument("groups", nargs="+", choices=sorted(FILES))
    args = parser.parse_args()
    started = time.time()
    for group in args.groups:
        for rel, url, expected in FILES[group]:
            state = fetch(os.path.join(args.root, rel), url, expected)
            print(f"  {state}: {rel}", flush=True)
    print(f"models ready ({', '.join(args.groups)}) in {time.time() - started:.0f} s")
    return 0


if __name__ == "__main__":
    sys.exit(main())

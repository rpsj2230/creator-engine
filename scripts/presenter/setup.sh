#!/usr/bin/env bash
# Sets up the presenter on a worker: Python environments, the MuseTalk code
# and the model files, all at fixed versions.
#
#   bash scripts/presenter/setup.sh <dir> lipsync voice
#
# lipsync: lip-sync, sharpening and look preparation (about 4 GB of models)
# voice:   the cloned voice (about 3 GB of models)
#
# uv (a fast Python installer) is fetched at a fixed version and checked
# against its checksum; it brings its own Python 3.10, so the runner's Python
# is left as it is. Each part that works leaves a file ".ready-<part>", which
# the worker checks before using it.
#
# PRESENTER_DEVICE=cuda (a graphics card on Modal, Kaggle or Colab): the
# lip-sync's PyTorch is the CUDA 12.1 build, and OpenVINO (for the CPU) is
# not prepared.
set -euo pipefail
ROOT="$(mkdir -p "$1" && cd "$1" && pwd)"
shift
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
UV_VERSION="0.11.32"
UV_SHA256="aab924fd522efd06f1c5f3b93a243864fc453132c94b2dc49f1371b528a4b967"
MUSETALK_COMMIT="c7513c27150a86d8c11222a5058940269fd06196"
CHATTERBOX_COMMIT="ab55923c27757c90cfcc407baa57dc25a7d25217"
PERTH_COMMIT="ff1c8ac55a976971245cdd53c18d6131ca00d993"
TORCH_INDEX="https://download.pytorch.org/whl/cpu"
TORCH_GPU_INDEX="https://download.pytorch.org/whl/cu121"
OPENVINO_VERSION="2026.4.1"

UV="$ROOT/bin/uv"
if [ ! -x "$UV" ]; then
  mkdir -p "$ROOT/bin"
  curl -fsSL --retry 3 -o "$ROOT/uv.tar.gz" "https://github.com/astral-sh/uv/releases/download/$UV_VERSION/uv-x86_64-unknown-linux-gnu.tar.gz"
  echo "$UV_SHA256  $ROOT/uv.tar.gz" | sha256sum -c --quiet
  tar xzf "$ROOT/uv.tar.gz" -C "$ROOT/bin" --strip-components 1
  rm -f "$ROOT/uv.tar.gz"
fi
export UV_CACHE_DIR="${UV_CACHE_DIR:-$ROOT/uv-cache}" UV_PYTHON_INSTALL_DIR="${UV_PYTHON_INSTALL_DIR:-$ROOT/python}"

for part in "$@"; do
  # Marked ready only once every step of the part has worked.
  rm -f "$ROOT/.ready-$part"
  case "$part" in
    lipsync)
      "$UV" venv --quiet --python 3.10 "$ROOT/venv-lipsync"
      PY="$ROOT/venv-lipsync/bin/python"
      if [ "${PRESENTER_DEVICE:-cpu}" = "cuda" ]; then
        "$UV" pip install --quiet --python "$PY" --index-url "$TORCH_GPU_INDEX" "torch==2.4.1+cu121" "torchvision==0.19.1+cu121"
      else
        "$UV" pip install --quiet --python "$PY" --index-url "$TORCH_INDEX" "torch==2.4.1+cpu" "torchvision==0.19.1+cpu"
      fi
      "$UV" pip install --quiet --python "$PY" -r "$HERE/requirements-lipsync.txt"
      "$UV" pip install --quiet --python "$PY" --no-deps "facexlib==0.3.0" "mediapipe==0.10.21"
      # OpenVINO, the faster engine for the lip-sync (fast.py), without its
      # usage-reporting package (openvino-telemetry), which it does not need.
      "$UV" pip install --quiet --python "$PY" --no-deps "openvino==$OPENVINO_VERSION"
      # MuseTalk's code (MIT) at a fixed commit: only its musetalk/ folder.
      if [ ! -d "$ROOT/musetalk/musetalk" ]; then
        mkdir -p "$ROOT/musetalk"
        git -C "$ROOT/musetalk" init -q
        git -C "$ROOT/musetalk" remote add origin https://github.com/TMElyralab/MuseTalk.git 2>/dev/null || true
        git -C "$ROOT/musetalk" sparse-checkout set musetalk
        git -C "$ROOT/musetalk" fetch -q --depth 1 --filter=blob:none origin "$MUSETALK_COMMIT"
        git -C "$ROOT/musetalk" checkout -q FETCH_HEAD
      fi
      python3 "$HERE/models.py" --root "$ROOT" lipsync
      # Every module prepare and lipsync import, not only the main ones.
      "$PY" "$HERE/presenter.py" check --root "$ROOT"
      # The faster engine, converted and checked against PyTorch once per job.
      # Optional: if it fails or differs, the lip-sync runs on PyTorch.
      if [ "${PRESENTER_ENGINE:-auto}" != "torch" ] && [ "${PRESENTER_DEVICE:-cpu}" != "cuda" ]; then
        # About 3.6 GB on disk and up to 13 GB of memory while converting; a
        # failed or stopped conversion leaves no half-written files behind.
        "$PY" "$HERE/presenter.py" convert --root "$ROOT" || {
          echo "faster engine not prepared; PyTorch is used"
          rm -rf "$ROOT/openvino"
        }
      fi
      echo "lip-sync ready"
      touch "$ROOT/.ready-lipsync"
      ;;
    voice)
      "$UV" venv --quiet --python 3.10 "$ROOT/venv-voice"
      PY="$ROOT/venv-voice/bin/python"
      "$UV" pip install --quiet --python "$PY" --index-url "$TORCH_INDEX" "torch==2.6.0+cpu" "torchaudio==2.6.0+cpu"
      "$UV" pip install --quiet --python "$PY" -r "$HERE/requirements-voice.txt"
      "$UV" pip install --quiet --python "$PY" --no-deps \
        "resemble-perth @ git+https://github.com/resemble-ai/Perth.git@$PERTH_COMMIT" \
        "chatterbox-tts @ git+https://github.com/resemble-ai/chatterbox.git@$CHATTERBOX_COMMIT"
      python3 "$HERE/models.py" --root "$ROOT" voice
      "$PY" -c "from chatterbox.tts_turbo import ChatterboxTurboTTS; print('cloned voice ready')"
      touch "$ROOT/.ready-voice"
      ;;
    *)
      echo "setup.sh: unknown part $part (lipsync or voice)" >&2
      exit 2
      ;;
  esac
done

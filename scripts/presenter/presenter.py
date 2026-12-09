#!/usr/bin/env python3
"""The owner's presenter, on the CPU: a look is prepared once, then lip-synced
to each video's voice.

  check --root R
      Imports every module the other two use (run by setup.sh).

  prepare --root R --source clip.mp4 --hd look.mp4 --data look.npz [--blur] [--max-seconds 8]
      Turns a clip of the owner into a sharp 1080x1920 look at 30 frames a
      second: cut to 9:16 around the face, sharpened with Real-ESRGAN (sr.py),
      the background optionally softened. Then finds the face in every frame,
      encodes each face crop and builds the mask that blends a new mouth in.
      Slow (about 10 s a frame), so it runs once per look.

  lipsync --root R --hd look.mp4 --data look.npz --voice voice.mp3 --out talk.mp4
          [--seconds S] [--sharpen-until S]
      Moves the look's lips to the voice with MuseTalk 1.5 (one UNet step per
      frame). The clip plays forwards then backwards, so any length fits. The
      video is padded with silence to --seconds, so the mouth rests at the end.
      Frames before --sharpen-until (the full-screen hook) get the new mouth
      sharpened too. Writes video only; the render adds the sound.

Both print a JSON line last, for the worker. R is the folder models.py
filled; the MuseTalk code is checked out in R/musetalk. Weight files are
loaded with PyTorch's safe loader (TORCH_FORCE_WEIGHTS_ONLY_LOAD=1).

Nothing here names or describes the owner: logs show counts and times only.
"""
import argparse
import json
import os
import subprocess
import sys
import time

import cv2
import numpy as np

FPS = 30
WIDTH, HEIGHT = 1080, 1920
EXTRA_MARGIN = 10  # MuseTalk 1.5: room below the chin
BATCH = int(os.environ.get("PRESENTER_BATCH", "8"))
DENOISE = 0.2  # Real-ESRGAN mix: a little smoothing, most of the texture kept
TEXTURE = 0.2  # share of the plain upscale mixed back, for natural skin


def log(message):
    print(message, file=sys.stderr, flush=True)


def setup_torch(root):
    import torch

    torch.set_num_threads(int(os.environ.get("PRESENTER_THREADS", str(os.cpu_count() or 4))))
    # Some libraries load weights without saying where; there is no GPU here.
    original = torch.load

    def cpu_load(*args, **kwargs):
        kwargs.setdefault("map_location", "cpu")
        return original(*args, **kwargs)

    torch.load = cpu_load
    musetalk = os.path.join(root, "musetalk")
    if not os.path.isdir(os.path.join(musetalk, "musetalk")):
        raise SystemExit("presenter: the MuseTalk code is missing (run the setup step)")
    sys.path.insert(0, musetalk)
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    # MuseTalk finds its face parser through paths relative to its folder.
    os.chdir(musetalk)
    return torch


def probe(path):
    out = subprocess.run(
        ["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height,r_frame_rate",
         "-show_entries", "format=duration", "-of", "json", path],
        check=True, capture_output=True, text=True).stdout
    info = json.loads(out)
    stream = info["streams"][0]
    num, den = (stream.get("r_frame_rate") or "30/1").split("/")
    return int(stream["width"]), int(stream["height"]), float(num) / float(den or 1), float(info["format"].get("duration") or 0)


def read_frames(path):
    cap = cv2.VideoCapture(path)
    frames = []
    while True:
        ok, frame = cap.read()
        if not ok:
            break
        frames.append(frame)
    cap.release()
    return frames


def encoder(path, width, height, crf, preset="medium"):
    return subprocess.Popen(
        ["ffmpeg", "-y", "-v", "error", "-f", "rawvideo", "-pix_fmt", "bgr24", "-s", f"{width}x{height}", "-r", str(FPS),
         "-i", "-", "-an", "-c:v", "libx264", "-preset", preset, "-crf", str(crf), "-pix_fmt", "yuv420p",
         "-movflags", "+faststart", path],
        stdin=subprocess.PIPE)


def smooth(values, window):
    """Centred moving average along the first axis (shorter at the edges)."""
    values = np.asarray(values, dtype=np.float64)
    if window <= 1:
        return values
    out = np.empty_like(values)
    half = window // 2
    for i in range(len(values)):
        out[i] = values[max(0, i - half): i + half + 1].mean(axis=0)
    return out


def face_models(root):
    from facexlib.alignment import init_alignment_model
    from facexlib.detection import init_detection_model

    weights = os.path.join(root, "facexlib")
    detector = init_detection_model("retinaface_resnet50", half=False, device="cpu", model_rootpath=weights)
    aligner = init_alignment_model("awing_fan", device="cpu", model_rootpath=weights)
    return detector, aligner


def find_face(detector, frame):
    """The largest face's box, found on a half-size copy (four times faster)."""
    import torch

    small = cv2.resize(frame, (frame.shape[1] // 2, frame.shape[0] // 2), interpolation=cv2.INTER_AREA)
    with torch.no_grad():
        boxes = detector.detect_faces(small, 0.97)
    if not len(boxes):
        return None
    best = max(boxes, key=lambda b: (b[2] - b[0]) * (b[3] - b[1]))
    return np.array(best[:4], dtype=np.float64) * 2


def landmarks_68(detector, aligner, frames):
    import torch
    from facexlib.alignment import landmark_98_to_68

    out, last = [], None
    for i, frame in enumerate(frames):
        box = find_face(detector, frame)
        if box is None:
            box = last
        if box is None:
            raise SystemExit(f"presenter: no face found in frame {i} of the look")
        last = box
        # A little wider than the detector's box, so the whole jaw is inside.
        x1, y1, x2, y2 = box
        w, h = x2 - x1, y2 - y1
        x1, x2 = max(0, x1 - 0.1 * w), min(frame.shape[1], x2 + 0.1 * w)
        y1, y2 = max(0, y1 - 0.05 * h), min(frame.shape[0], y2 + 0.1 * h)
        crop = frame[int(y1):int(y2), int(x1):int(x2)]
        with torch.no_grad():
            points = landmark_98_to_68(aligner.get_landmarks(crop))
        points[:, 0] += int(x1)
        points[:, 1] += int(y1)
        out.append(points)
        if i % 60 == 0:
            log(f"  face points {i}/{len(frames)}")
    return np.stack(out)


def mouth_boxes(points, height):
    """MuseTalk's rule: from the nose (point 29) to the chin, mirrored upwards."""
    boxes = []
    for lm in points:
        nose = lm[29]
        down = lm[:, 1].max() - nose[1]
        y1 = max(0, nose[1] - down)
        boxes.append([lm[:, 0].min(), y1, lm[:, 0].max(), min(height, lm[:, 1].max() + EXTRA_MARGIN)])
    return np.array(boxes)


def circle_box(points, width, height):
    """A square around the head, for the corner circle: [x, y, side]."""
    lm = np.median(points, axis=0)
    brow = lm[17:27, 1].min()
    chin = lm[:, 1].max()
    face_h = chin - brow
    side = min(width, height, int(round(face_h * 2.3)))
    cx = float(lm[:, 0].mean())
    x = int(round(min(max(0, cx - side / 2), width - side)))
    y = int(round(min(max(0, brow - face_h * 0.75), height - side)))
    return [x, y, side]


def nine_by_sixteen(width, height, face):
    """The largest 9:16 window, centred on the face (cut from a wider or taller clip)."""
    cx, cy = face
    if width * 16 > height * 9:  # wider than 9:16: full height
        cw = int(round(height * 9 / 16 / 2)) * 2
        x = int(round(min(max(0, cx - cw / 2), width - cw)))
        return cw, height, x, 0
    ch = int(round(width * 16 / 9 / 2)) * 2
    y = int(round(min(max(0, cy - ch * 0.38), height - ch)))
    return width, min(ch, height), 0, y


def softener():
    """Blurs what is behind the person (MediaPipe selfie segmentation, Apache-2.0)."""
    import mediapipe as mp

    segmenter = mp.solutions.selfie_segmentation.SelfieSegmentation(model_selection=0)
    state = {"previous": None}

    def soften(frame, strength=31):
        mask = segmenter.process(cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)).segmentation_mask.astype(np.float32)
        # Steady edges: blended with the last frame's mask, then softened.
        if state["previous"] is not None:
            mask = 0.6 * mask + 0.4 * state["previous"]
        state["previous"] = mask
        mask = cv2.GaussianBlur(np.clip((mask - 0.45) / 0.3, 0, 1), (0, 0), 2)[..., None]
        h, w = frame.shape[:2]
        small = cv2.GaussianBlur(cv2.resize(frame, (w // 4, h // 4), interpolation=cv2.INTER_AREA), (0, 0), strength / 4)
        back = cv2.resize(small, (w, h), interpolation=cv2.INTER_LINEAR).astype(np.float32) * 0.85
        return (frame.astype(np.float32) * mask + back * (1 - mask)).astype(np.uint8)

    return soften


def prepare(args):
    source, hd_path, data_path = (os.path.abspath(p) for p in (args.source, args.hd, args.data))
    torch = setup_torch(args.root)
    from musetalk.models.vae import VAE
    from musetalk.utils.blending import get_image_prepare_material
    from musetalk.utils.face_parsing import FaceParsing
    from sr import load_sr, sr_image

    started = time.time()
    width, height, _, duration = probe(source)
    if duration <= 0.5:
        raise SystemExit("presenter: the clip is too short (under half a second)")
    detector, aligner = face_models(args.root)

    # Where the face is, from a few frames spread over the clip.
    cap = cv2.VideoCapture(source)
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT)) or 1
    centres = []
    for k in range(5):
        cap.set(cv2.CAP_PROP_POS_FRAMES, int(k * total / 5))
        ok, frame = cap.read()
        box = find_face(detector, frame) if ok else None
        if box is not None:
            centres.append(((box[0] + box[2]) / 2, (box[1] + box[3]) / 2))
    cap.release()
    if not centres:
        raise SystemExit("presenter: no face found in the clip")
    cw, ch, cx, cy = nine_by_sixteen(width, height, np.median(np.array(centres), axis=0))

    # The 9:16 window at 30 frames a second, nearly lossless, as the source of the look.
    work = hd_path + ".crop.mp4"
    seconds = min(duration, args.max_seconds)
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", source, "-t", f"{seconds:.3f}", "-an",
                    "-vf", f"crop={cw}:{ch}:{cx}:{cy},fps={FPS}", "-c:v", "libx264", "-crf", "8", "-preset", "fast", work],
                   check=True)
    frames = read_frames(work)
    os.remove(work)
    log(f"look: {len(frames)} frames, {cw}x{ch} cut from {width}x{height}")

    net = load_sr(os.path.join(args.root, "esrgan", "realesr-general-x4v3.pth"), DENOISE) if ch < HEIGHT else None
    soften = softener() if args.blur else None
    enc = encoder(hd_path, WIDTH, HEIGHT, crf=12, preset="slow")
    hd = []
    t0 = time.time()
    for i, frame in enumerate(frames):
        plain = cv2.resize(frame, (WIDTH, HEIGHT), interpolation=cv2.INTER_LANCZOS4 if ch < HEIGHT else cv2.INTER_AREA)
        if net is not None:
            sharp = cv2.resize(sr_image(net, frame), (WIDTH, HEIGHT), interpolation=cv2.INTER_AREA)
            plain = cv2.addWeighted(sharp, 1 - TEXTURE, plain, TEXTURE, 0)
        if soften is not None:
            plain = soften(plain)
        enc.stdin.write(np.ascontiguousarray(plain).tobytes())
        hd.append(plain)
        if i % 20 == 0:
            log(f"  sharpened {i}/{len(frames)} ({(time.time() - t0) / (i + 1):.1f} s a frame)")
    enc.stdin.close()
    if enc.wait() != 0:
        raise SystemExit("presenter: could not write the look")
    sharpen_s = time.time() - t0
    del frames

    points = smooth(landmarks_68(detector, aligner, hd), 5)
    boxes = np.round(smooth(mouth_boxes(points, HEIGHT), 3)).astype(np.int32)
    vae = VAE(model_path="./models/sd-vae", resized_img=256)
    parser = FaceParsing(left_cheek_width=90, right_cheek_width=90)
    latents, masks, crops = [], [], []
    for i, (frame, (x1, y1, x2, y2)) in enumerate(zip(hd, boxes)):
        face = cv2.resize(frame[y1:y2, x1:x2], (256, 256), interpolation=cv2.INTER_LANCZOS4)
        with torch.no_grad():
            latents.append(vae.get_latents_for_unet(face).numpy().astype(np.float16))
        mask, crop = get_image_prepare_material(frame, [int(x1), int(y1), int(x2), int(y2)], upper_boundary_ratio=0.5,
                                                expand=1.5, fp=parser, mode="jaw")
        masks.append(np.asarray(mask, dtype=np.uint8))
        crops.append([int(v) for v in crop])
        if i % 60 == 0:
            log(f"  encoded {i}/{len(hd)}")
    shapes = np.array([m.shape for m in masks], dtype=np.int32)
    np.savez_compressed(
        data_path,
        version=np.array(1),
        fps=np.array(FPS),
        boxes=boxes,
        crop_boxes=np.array(crops, dtype=np.int32),
        latents=np.concatenate(latents),
        mask_shapes=shapes,
        masks=np.concatenate([m.reshape(-1) for m in masks]),
        circle=np.array(circle_box(points, WIDTH, HEIGHT), dtype=np.int32),
    )
    print(json.dumps({
        "frames": len(hd),
        "seconds": round(len(hd) / FPS, 3),
        "circle": circle_box(points, WIDTH, HEIGHT),
        "sharpen_seconds": round(sharpen_s, 1),
        "total_seconds": round(time.time() - started, 1),
    }))


def load_data(path):
    data = np.load(path, allow_pickle=False)
    if int(data["version"]) != 1:
        raise SystemExit("presenter: the look's face data is from another version; prepare the look again")
    shapes = data["mask_shapes"]
    flat = data["masks"]
    masks, at = [], 0
    for h, w in shapes:
        masks.append(flat[at: at + h * w].reshape(h, w))
        at += h * w
    return {
        "fps": int(data["fps"]),
        "boxes": data["boxes"],
        "crop_boxes": data["crop_boxes"],
        "latents": data["latents"].astype(np.float32),
        "masks": masks,
        "circle": [int(v) for v in data["circle"]],
    }


def lipsync(args):
    hd_path, data_path, voice, out = (os.path.abspath(p) for p in (args.hd, args.data, args.voice, args.out))
    torch = setup_torch(args.root)
    from transformers import WhisperModel

    from musetalk.models.unet import PositionalEncoding, UNet
    from musetalk.models.vae import VAE
    from musetalk.utils.audio_processor import AudioProcessor
    from musetalk.utils.blending import get_image_blending

    started = time.time()
    look = load_data(data_path)
    frames = read_frames(hd_path)
    if len(frames) != len(look["boxes"]):
        raise SystemExit("presenter: the look's video and face data do not match; prepare the look again")

    # The voice as 16 kHz mono, padded with silence to the video's length.
    wav = out + ".voice.wav"
    pad = ["-af", f"apad=whole_dur={args.seconds:.3f}"] if args.seconds > 0 else []
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", voice, "-vn", "-ac", "1", "-ar", "16000", *pad, wav], check=True)

    vae = VAE(model_path="./models/sd-vae", resized_img=256)
    unet = UNet(unet_config="./models/musetalkV15/musetalk.json", model_path="./models/musetalkV15/unet.pth",
                device=torch.device("cpu"))
    positions = PositionalEncoding(d_model=384)
    audio = AudioProcessor(feature_extractor_path="./models/whisper")
    whisper = WhisperModel.from_pretrained("./models/whisper").eval()
    features, samples = audio.get_audio_feature(wav)
    with torch.no_grad():
        chunks = audio.get_whisper_chunk(features, "cpu", torch.float32, whisper, samples, fps=look["fps"],
                                         audio_padding_length_left=2, audio_padding_length_right=2)
    os.remove(wav)
    count = len(chunks)
    log(f"lip-sync: {count} frames to make ({count / look['fps']:.1f} s)")

    sharpen = None
    if args.sharpen_until > 0:
        from sr import load_sr, sr_image

        net = load_sr(os.path.join(args.root, "esrgan", "realesr-general-x4v3.pth"), DENOISE)
        sharpen = lambda face: sr_image(net, face)  # noqa: E731

    order = list(range(len(frames))) + list(range(len(frames) - 1, -1, -1))
    latents = torch.from_numpy(look["latents"])
    height, width = frames[0].shape[:2]
    enc = encoder(out, width, height, crf=14)
    step = torch.tensor([0])
    t_model = t_paste = 0.0
    for start in range(0, count, BATCH):
        index = [order[i % len(order)] for i in range(start, min(start + BATCH, count))]
        ta = time.time()
        with torch.no_grad():
            sound = positions(chunks[start:start + len(index)])
            predicted = unet.model(latents[index], step, encoder_hidden_states=sound).sample
            faces = vae.decode_latents(predicted)
        tb = time.time()
        for k, fi in enumerate(index):
            x1, y1, x2, y2 = (int(v) for v in look["boxes"][fi])
            face = cv2.resize(faces[k], (x2 - x1, y2 - y1), interpolation=cv2.INTER_LANCZOS4)
            if sharpen is not None and (start + k) / look["fps"] < args.sharpen_until:
                # The mouth is drawn at 256 px: on full-screen frames it is
                # sharpened like the look, so it matches the rest of the face.
                big = cv2.resize(sharpen(faces[k]), (x2 - x1, y2 - y1), interpolation=cv2.INTER_AREA)
                face = cv2.addWeighted(big, 1 - TEXTURE, face, TEXTURE, 0)
            frame = get_image_blending(frames[fi], face, [x1, y1, x2, y2], look["masks"][fi],
                                       [int(v) for v in look["crop_boxes"][fi]])
            enc.stdin.write(np.ascontiguousarray(frame).tobytes())
        t_model += tb - ta
        t_paste += time.time() - tb
        done = start + len(index)
        if (start // BATCH) % 25 == 0:
            log(f"  {done}/{count} frames, {(time.time() - started) / done:.2f} s a frame")
    enc.stdin.close()
    if enc.wait() != 0:
        raise SystemExit("presenter: could not write the lip-synced video")
    print(json.dumps({
        "frames": count,
        "fps": look["fps"],
        "seconds": round(count / look["fps"], 3),
        "circle": look["circle"],
        "model_seconds": round(t_model, 1),
        "paste_seconds": round(t_paste, 1),
        "total_seconds": round(time.time() - started, 1),
    }))


def check(args):
    """Imports everything prepare and lipsync use, so the set-up step finds a
    missing package before a video needs it."""
    setup_torch(args.root)
    import diffusers  # noqa: F401
    import librosa  # noqa: F401
    import mediapipe  # noqa: F401
    from facexlib.alignment import init_alignment_model, landmark_98_to_68  # noqa: F401
    from facexlib.detection import init_detection_model  # noqa: F401
    from transformers import WhisperModel  # noqa: F401
    from musetalk.models.unet import PositionalEncoding, UNet  # noqa: F401
    from musetalk.models.vae import VAE  # noqa: F401
    from musetalk.utils.audio_processor import AudioProcessor  # noqa: F401
    from musetalk.utils.blending import get_image_blending, get_image_prepare_material  # noqa: F401
    from musetalk.utils.face_parsing import FaceParsing  # noqa: F401
    from sr import load_sr, sr_image  # noqa: F401
    print(json.dumps({"ok": True}))


def main():
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest="command", required=True)
    p = sub.add_parser("prepare")
    p.add_argument("--root", required=True)
    p.add_argument("--source", required=True)
    p.add_argument("--hd", required=True)
    p.add_argument("--data", required=True)
    p.add_argument("--blur", action="store_true")
    p.add_argument("--max-seconds", type=float, default=8.0)
    s = sub.add_parser("lipsync")
    s.add_argument("--root", required=True)
    s.add_argument("--hd", required=True)
    s.add_argument("--data", required=True)
    s.add_argument("--voice", required=True)
    s.add_argument("--out", required=True)
    s.add_argument("--seconds", type=float, default=0.0)
    s.add_argument("--sharpen-until", type=float, default=0.0)
    c = sub.add_parser("check")
    c.add_argument("--root", required=True)
    args = parser.parse_args()
    args.root = os.path.abspath(args.root)
    if args.command == "check":
        check(args)
    elif args.command == "prepare":
        prepare(args)
    else:
        lipsync(args)
    return 0


if __name__ == "__main__":
    sys.exit(main())

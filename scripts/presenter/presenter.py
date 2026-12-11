#!/usr/bin/env python3
"""The owner's presenter, on the CPU: a look is prepared once, then lip-synced
to each video's voice.

  check --root R
      Imports every module the others use (run by setup.sh).

  prepare --root R --source clip.mp4 --hd look.mp4 --data look.npz [--blur] [--max-seconds 8]
          [--wide-hd wide.mp4 --wide-data wide.npz] [--cutout person.png] [--still still.jpg]
      Turns a clip of the owner into a sharp 1080x1920 look at 30 frames a
      second: cut to 9:16 around the face, sharpened with Real-ESRGAN (sr.py),
      the background optionally softened. Then finds the face in every frame,
      encodes each face crop and builds the mask that blends a new mouth in.
      With --wide-hd/--wide-data, the same for a 16:9 close-up at 1920x1080
      (for long videos); with --cutout, the owner cut out of one calm frame
      as a PNG with a clear background (for covers; the portrait model is
      fetched the first time it is needed); with --still, that calm frame
      whole as a JPEG (for covers too). The result says where the face is in
      the still and in the cut-out ("still_face", "cutout_face"; see
      face_place). The extras are optional: if one fails, the result line
      says so and the look itself still counts. Slow (about 10 s a frame),
      so it runs once per look.

  photo --root R --source picture.jpg --still still.jpg [--cutout person.png]
      Prepares a photo of the owner for covers: the photo turned upright (as
      its camera recorded), at most 2160 pixels on its long side, as a JPEG;
      the owner cut out of it as with --cutout above; and where the face is
      in each. The largest face counts. No face is a failure; a cut-out that
      fails is reported ("cutout_error") and the still still counts. About a
      minute.

  lipsync --root R --hd look.mp4 --data look.npz --voice voice.mp3 --out part.mp4
          --start F --end F --fps N --kind full|circle [--circle-size D]
          [--seconds S] [--until-voice]
      Moves the look's lips to the voice with MuseTalk 1.5 (one UNet step per
      frame), for frames F to F (end not included) at N frames a second,
      counted from the start of the voice: one part of a video, so several
      jobs can share a long one. The clip plays forwards then backwards, by
      time, so parts join without a jump. The voice is padded with silence to
      S seconds, so the mouth rests at the end; with --until-voice the part
      runs to the end of the (padded) voice. "full" writes whole frames with
      the new mouth sharpened like the look (the full-screen hook); "circle"
      writes only the square around the head, at D x D (the corner circle).
      Writes video only; the render adds the sound.

Each prints a JSON line last, for the worker. R is the folder models.py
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
# The portrait cut-out model (models.py "cutout"): 1024x1024, ImageNet colours.
CUTOUT_SIZE = 1024
CUTOUT_MEAN = np.array([0.485, 0.456, 0.406], np.float32)
CUTOUT_STD = np.array([0.229, 0.224, 0.225], np.float32)
# Covers: the stills' JPEG quality, a photo's longest side (never enlarged),
# the smallest photo worth using, and the smallest face (brows to chin, as a
# share of the picture's height) a cover can place.
STILL_QUALITY = 92
PHOTO_MAX_SIDE = 2160
PHOTO_MIN_SIDE = 480
FACE_MIN_SHARE = 0.03


def log(message):
    print(message, file=sys.stderr, flush=True)


def pick_device(torch):
    """The graphics card when asked for (PRESENTER_DEVICE=cuda, on Modal,
    Kaggle or Colab) and present; the CPU otherwise (GitHub's runners)."""
    if os.environ.get("PRESENTER_DEVICE", "cpu").lower() == "cuda":
        if torch.cuda.is_available():
            return torch.device("cuda")
        log("presenter: no graphics card found; the CPU is used")
    return torch.device("cpu")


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


def encoder(path, width, height, crf, preset="medium", fps=FPS):
    return subprocess.Popen(
        ["ffmpeg", "-y", "-v", "error", "-f", "rawvideo", "-pix_fmt", "bgr24", "-s", f"{width}x{height}", "-r", str(fps),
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


def find_face(detector, frame, shrink=2):
    """The largest face's box, found on a copy shrunk this many times (half
    size by default: four times faster)."""
    import torch

    small = frame if shrink == 1 else cv2.resize(frame, (frame.shape[1] // shrink, frame.shape[0] // shrink), interpolation=cv2.INTER_AREA)
    with torch.no_grad():
        boxes = detector.detect_faces(small, 0.97)
    if not len(boxes):
        return None
    best = max(boxes, key=lambda b: (b[2] - b[0]) * (b[3] - b[1]))
    return np.array(best[:4], dtype=np.float64) * shrink


def face_points(aligner, frame, box):
    """The 68 face points in the detector's box, in the frame's pixels."""
    import torch
    from facexlib.alignment import landmark_98_to_68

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
    return points


def landmarks_68(detector, aligner, frames):
    out, last = [], None
    for i, frame in enumerate(frames):
        box = find_face(detector, frame)
        if box is None:
            box = last
        if box is None:
            raise SystemExit(f"presenter: no face found in frame {i} of the look")
        last = box
        out.append(face_points(aligner, frame, box))
        if i % 60 == 0:
            log(f"  face points {i}/{len(frames)}")
    return np.stack(out)


def face_place(points, width, height):
    """Where the face is in a picture of width x height pixels, for placing it
    on a cover (FacePlace in presenter-core.ts): x, the bridge of the nose
    (points 27 to 30); y, midway between the brows (19, 24) and the chin (8);
    size, brows to chin; each a share of the picture's width or height."""
    lm = np.asarray(points, dtype=np.float64)
    brow = min(lm[19, 1], lm[24, 1])
    chin = lm[8, 1]

    def share(value):
        return round(float(min(1.0, max(0.0, value))), 4)

    return {
        "x": share(lm[27:31, 0].mean() / width),
        "y": share((brow + chin) / 2 / height),
        "size": share((chin - brow) / height),
        "width": int(width),
        "height": int(height),
    }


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


def window(width, height, face, aspect, face_at, head=None):
    """The largest window of the given shape (width / height), around the face.
    When it is cut from a taller picture, the face sits face_at of the way down,
    or lower when that keeps the top of the head in; the chin always stays in
    (head: the top of the head and the bottom of the chin, with room)."""
    cx, cy = face
    if width > height * aspect:  # wider than the window: full height
        cw = int(round(height * aspect / 2)) * 2
        x = int(round(min(max(0, cx - cw / 2), width - cw)))
        return cw, height, x, 0
    ch = min(height, int(round(width / aspect / 2)) * 2)
    y = cy - ch * face_at
    if head is not None:
        y = max(min(y, head[0]), head[1] - ch)
    y = int(round(min(max(0, y), height - ch)))
    return width, ch, 0, y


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


def cut_window(source, seconds, cw, ch, cx, cy, work):
    """The window of the clip at 30 frames a second, nearly lossless."""
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", source, "-t", f"{seconds:.3f}", "-an",
                    "-vf", f"crop={cw}:{ch}:{cx}:{cy},fps={FPS}", "-c:v", "libx264", "-crf", "8", "-preset", "fast", work],
                   check=True)
    frames = read_frames(work)
    os.remove(work)
    return frames


def build_look(torch, models, frames, hd_path, data_path, width, height, soften, what):
    """Sharpens the frames to width x height, writes the look's video, then
    its face data (mouth boxes, face latents, blend masks, the head's square).
    Returns the sharp frames, the face points and the head's square."""
    from musetalk.utils.blending import get_image_prepare_material
    from sr import sr_image

    small = frames[0].shape[0] < height
    net = models["sr"]() if small else None
    enc = encoder(hd_path, width, height, crf=12, preset="slow")
    hd = []
    t0 = time.time()
    for i, frame in enumerate(frames):
        plain = cv2.resize(frame, (width, height), interpolation=cv2.INTER_LANCZOS4 if small else cv2.INTER_AREA)
        if net is not None:
            sharp = cv2.resize(sr_image(net, frame), (width, height), interpolation=cv2.INTER_AREA)
            plain = cv2.addWeighted(sharp, 1 - TEXTURE, plain, TEXTURE, 0)
        if soften is not None:
            plain = soften(plain)
        enc.stdin.write(np.ascontiguousarray(plain).tobytes())
        hd.append(plain)
        if i % 20 == 0:
            log(f"  {what}: sharpened {i}/{len(frames)} ({(time.time() - t0) / (i + 1):.1f} s a frame)")
    enc.stdin.close()
    if enc.wait() != 0:
        raise SystemExit(f"presenter: could not write the {what}")
    sharpen_s = time.time() - t0

    detector, aligner = models["faces"]
    points = smooth(landmarks_68(detector, aligner, hd), 5)
    boxes = np.round(smooth(mouth_boxes(points, height), 3)).astype(np.int32)
    vae, parser = models["vae"](), models["parser"]()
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
            log(f"  {what}: encoded {i}/{len(hd)}")
    head = circle_box(points, width, height)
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
        circle=np.array(head, dtype=np.int32),
    )
    return hd, points, head, sharpen_s


def calm_frame(points):
    """The frame for a cover (see calm_scores)."""
    return int(np.argmax(calm_scores(points)))


def calm_scores(points):
    """How well each frame suits a cover: a calm, natural face. A talking clip is full of
    half-said words, and a frame in the middle of one looks odd on a still
    picture (the owner found the widest-mouth frame "weird", 10 December
    2026). So: lips together, a relaxed smile if there is one, both eyes open,
    looking straight at the camera, and the head still (no movement blur).
    Each measure is compared with the clip's own typical value, so the choice
    does not depend on the size of the face."""
    points = np.asarray(points, dtype=np.float64)

    def eye_open(lm, a, b):
        eye = lm[a:b]
        return (np.linalg.norm(eye[1] - eye[5]) + np.linalg.norm(eye[2] - eye[4])) / (2 * np.linalg.norm(eye[0] - eye[3]) + 1e-6)

    def usual(values):
        """How far each value is from the clip's middle value, in its usual spread."""
        middle = np.median(values)
        spread = np.median(np.abs(values - middle)) * 1.4826 + 1e-6
        return (values - middle) / spread

    jaw = np.array([np.linalg.norm(lm[16] - lm[0]) + 1e-6 for lm in points])
    eyes = np.array([(eye_open(lm, 36, 42) + eye_open(lm, 42, 48)) / 2 for lm in points])
    # The inner lips (60-67): how far apart the upper and lower ones are.
    gap = np.array([np.mean([np.linalg.norm(lm[61] - lm[67]), np.linalg.norm(lm[62] - lm[66]), np.linalg.norm(lm[63] - lm[65])]) for lm in points]) / jaw
    width = np.array([np.linalg.norm(lm[54] - lm[48]) for lm in points]) / jaw
    # A smile lifts the mouth's corners above the middle of the lips.
    lift = np.array([((lm[51, 1] + lm[57, 1]) / 2 - (lm[48, 1] + lm[54, 1]) / 2) for lm in points]) / jaw
    # Looking at the camera: the nose tip midway between the sides of the face.
    turn = np.array([abs(lm[30, 0] - (lm[0, 0] + lm[16, 0]) / 2) for lm in points]) / jaw
    # Still: how far the face points move to the next and previous frames.
    step = np.zeros(len(points))
    if len(points) > 1:
        moves = np.linalg.norm(np.diff(points, axis=0), axis=2).mean(axis=1) / jaw[1:]
        step[1:] += moves
        step[:-1] += moves
    score = -2.0 * usual(gap) + 0.5 * usual(width) + 0.5 * usual(lift) - 0.8 * usual(turn) - 0.8 * usual(step)
    return np.where(eyes >= 0.85 * np.median(eyes), score, score - 100.0)


def segment(segmenter, picture):
    """The person mask (0 to 1), at the picture's size: MediaPipe's quick,
    coarse look, used to find where the head and shoulders are."""
    h, w = picture.shape[:2]
    mask = segmenter.process(cv2.cvtColor(picture, cv2.COLOR_BGR2RGB)).segmentation_mask.astype(np.float32)
    return cv2.resize(mask, (w, h), interpolation=cv2.INTER_LINEAR)


def cutout_model(root):
    """The portrait model's file, fetched (and checked) the first time a look
    needs it, so jobs that only lip-sync never download its 1 GB."""
    import models  # beside this file; standard library only

    rel, url, expected = models.FILES["cutout"][0]
    path = os.path.join(root, rel)
    models.fetch(path, url, expected)
    return path


def portrait_mask(root, picture):
    """The person in a picture (0 to 1), at the picture's size, traced by the
    portrait model (BiRefNet, MIT): an outline that follows the ears, the jaw
    and the hair, and leaves out a door edge or a lamp right beside the head.
    About 20 seconds and 8 GB of memory on a 4-core runner."""
    import onnxruntime as ort

    options = ort.SessionOptions()
    options.intra_op_num_threads = int(os.environ.get("PRESENTER_THREADS", str(os.cpu_count() or 4)))
    options.enable_cpu_mem_arena = False  # a lower peak of memory
    options.enable_mem_pattern = False
    session = ort.InferenceSession(cutout_model(root), options, providers=["CPUExecutionProvider"])
    h, w = picture.shape[:2]
    rgb = cv2.resize(cv2.cvtColor(picture, cv2.COLOR_BGR2RGB), (CUTOUT_SIZE, CUTOUT_SIZE), interpolation=cv2.INTER_LINEAR)
    x = ((rgb.astype(np.float32) / 255.0 - CUTOUT_MEAN) / CUTOUT_STD).transpose(2, 0, 1)[None]
    logits = session.run(None, {session.get_inputs()[0].name: np.ascontiguousarray(x)})[0][0, 0]
    del session
    mask = 1.0 / (1.0 + np.exp(-np.clip(logits, -40, 40)))
    return np.clip(cv2.resize(mask.astype(np.float32), (w, h), interpolation=cv2.INTER_CUBIC), 0, 1)


def keep_person(mask, landmarks, threshold, opening=True):
    """Only the part of the mask joined to the face. With opening, thin pieces
    of the background stuck to it are cut away too (for the coarse mask)."""
    h, w = mask.shape
    solid = (mask > threshold).astype(np.uint8)
    if opening:
        k = max(3, int(round(min(w, h) * 0.025)) | 1)
        solid = cv2.morphologyEx(solid, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k, k)))
    count, labels, stats, _ = cv2.connectedComponentsWithStats(solid, 8)
    if count <= 1:
        raise SystemExit("presenter: no person found for the cut-out")
    keep = 1 + int(np.argmax(stats[1:, cv2.CC_STAT_AREA]))
    if landmarks is not None:
        nx, ny = (int(round(v)) for v in landmarks[30])
        if 0 <= nx < w and 0 <= ny < h and labels[ny, nx] > 0:
            keep = int(labels[ny, nx])
    return (labels == keep).astype(np.float32)


def cut_out(frame, path, landmarks, root):
    """The owner in one frame, head and shoulders, with a clear background (PNG).

    MediaPipe's quick look finds the head and shoulders; the portrait model
    then traces the outline in that part alone, at full detail. Only the part
    joined to the face is kept (a stray patch of background goes), and the
    colours along the edge are taken from just inside it, so no light rim of
    the old background shows on the cover's darker background.

    The picture ends at the bottom where the frame first cuts the body at a
    side, so the cover never shows a straight cut down an arm; the bottom
    itself sits on the cover's bottom edge. A clear margin is left on every
    other side, where the cover's soft shadow spreads (none along a cut).

    Returns the PNG's size [width, height] and where the face is in it
    (face_place, with cutLeft / cutRight when the frame cuts the body at that
    side), or None for the face without landmarks."""
    import mediapipe as mp

    h, w = frame.shape[:2]
    with mp.solutions.selfie_segmentation.SelfieSegmentation(model_selection=0) as segmenter:
        whole = segment(segmenter, frame)
    rough = keep_person(whole, landmarks, 0.75) * whole
    if float(rough.mean()) < 0.02:
        raise SystemExit("presenter: no person found for the cut-out")
    rows = np.where(rough.max(axis=1) > 0.5)[0]
    top, bottom = int(rows.min()), int(rows.max()) + 1
    # Where the frame first cuts the body at a side, within limits: at least
    # the shoulders, at most about two faces below the chin.
    edge = 3
    touching = np.where((rough[:, :edge].max(axis=1) > 0.5) | (rough[:, -edge:].max(axis=1) > 0.5))[0]
    touching = touching[touching > top]
    cut = int(touching.min()) if touching.size else bottom
    if landmarks is not None:
        brow = float(min(landmarks[19][1], landmarks[24][1]))
        chin = float(landmarks[8][1])
        face = max(1.0, chin - brow)
        cut = int(np.clip(cut, chin + 0.9 * face, chin + 2.4 * face))
    cut = max(top + 1, min(cut, bottom))
    # The outline, traced in the head and shoulders with room above the hair.
    y0 = max(0, top - int(round((cut - top) * 0.08)))
    mask = np.zeros((h, w), np.float32)
    mask[y0:cut] = portrait_mask(root, frame[y0:cut])
    # Only what is joined to the face (with its soft rim and loose hair); a
    # faint haze left by the model is cleared.
    solid = keep_person(mask, landmarks, 0.5, opening=False)
    reach = max(3, int(round(min(w, h) * 0.01)))
    near = cv2.dilate(solid, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * reach + 1, 2 * reach + 1)))
    alpha = np.clip((mask - 0.03) / 0.94, 0, 1) * cv2.GaussianBlur(near, (0, 0), reach / 2)
    if float(alpha.mean()) < 0.02:
        raise SystemExit("presenter: no person found for the cut-out")
    # The edge's colours from just inside it.
    inner = (alpha > 0.97).astype(np.float32)
    sigma = max(2.0, min(w, h) * 0.004)
    weight = cv2.GaussianBlur(inner, (0, 0), sigma)
    spread = cv2.GaussianBlur(frame.astype(np.float32) * inner[..., None], (0, 0), sigma) / np.maximum(weight, 1e-3)[..., None]
    rim = ((alpha < 0.97) & (weight > 0.02))[..., None]
    colour = np.clip(np.where(rim, spread, frame.astype(np.float32)), 0, 255).astype(np.uint8)

    rows = np.where(alpha.max(axis=1) > 0.05)[0]
    top = int(rows.min())
    part = alpha[top:cut]
    cols = np.where(part.max(axis=0) > 0.05)[0]
    x1, x2 = int(cols.min()), int(cols.max()) + 1
    rgba = np.dstack([colour, np.round(alpha * 255).astype(np.uint8)])[top:cut, x1:x2]
    # A clear margin for the shadow: on top, and on each side the frame does
    # not cut. The bottom is the cut, flush with the cover's edge.
    margin = max(8, int(round(min(w, h) * 0.04)))
    left = 0 if (part[:, :edge].max() > 0.5 and x1 == 0) else margin
    right = 0 if (part[:, -edge:].max() > 0.5 and x2 == w) else margin
    above = 0 if top == 0 else margin
    rgba = np.pad(rgba, ((above, 0), (left, right), (0, 0)))
    if not cv2.imwrite(path, rgba, [cv2.IMWRITE_PNG_COMPRESSION, 9]):
        raise SystemExit("presenter: could not write the cut-out")
    size = [int(rgba.shape[1]), int(rgba.shape[0])]
    face = None
    if landmarks is not None:
        # The frame's face points, moved as the picture was cropped and padded.
        moved = np.asarray(landmarks, dtype=np.float64) + np.array([left - x1, above - top], dtype=np.float64)
        face = face_place(moved, size[0], size[1])
        if left == 0:
            face["cutLeft"] = True
        if right == 0:
            face["cutRight"] = True
    return size, face


def prepare(args):
    source, hd_path, data_path = (os.path.abspath(p) for p in (args.source, args.hd, args.data))
    torch = setup_torch(args.root)
    from musetalk.models.vae import VAE
    from musetalk.utils.face_parsing import FaceParsing
    from sr import load_sr

    started = time.time()
    width, height, _, duration = probe(source)
    if duration <= 0.5:
        raise SystemExit("presenter: the clip is too short (under half a second)")
    detector, aligner = face_models(args.root)
    cache = {}

    def once(key, make):
        def get():
            if key not in cache:
                cache[key] = make()
            return cache[key]
        return get

    models = {
        "faces": (detector, aligner),
        "sr": once("sr", lambda: load_sr(os.path.join(args.root, "esrgan", "realesr-general-x4v3.pth"), DENOISE)),
        "vae": once("vae", lambda: VAE(model_path="./models/sd-vae", resized_img=256)),
        "parser": once("parser", lambda: FaceParsing(left_cheek_width=90, right_cheek_width=90)),
    }

    # Where the face is, from a few frames spread over the clip.
    cap = cv2.VideoCapture(source)
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT)) or 1
    centres, heads = [], []
    for k in range(5):
        cap.set(cv2.CAP_PROP_POS_FRAMES, int(k * total / 5))
        ok, frame = cap.read()
        box = find_face(detector, frame) if ok else None
        if box is not None:
            centres.append(((box[0] + box[2]) / 2, (box[1] + box[3]) / 2))
            # The top of the head with a little room (hair rises about half a
            # face above the face's box), and the chin with a little room.
            face = box[3] - box[1]
            heads.append((box[1] - 0.5 * face, box[3] + 0.12 * face))
    cap.release()
    if not centres:
        raise SystemExit("presenter: no face found in the clip")
    centre = np.median(np.array(centres), axis=0)
    head = tuple(float(v) for v in np.median(np.array(heads), axis=0))
    seconds = min(duration, args.max_seconds)
    soften = softener() if args.blur else None

    # The look: 9:16 around the face, sharpened to 1080x1920.
    cw, ch, cx, cy = window(width, height, centre, 9 / 16, 0.38, head)
    frames = cut_window(source, seconds, cw, ch, cx, cy, hd_path + ".crop.mp4")
    log(f"look: {len(frames)} frames, {cw}x{ch} cut from {width}x{height}")
    hd, points, head, sharpen_s = build_look(torch, models, frames, hd_path, data_path, WIDTH, HEIGHT, soften, "look")
    del frames
    result = {
        "frames": len(hd),
        "seconds": round(len(hd) / FPS, 3),
        "circle": head,
        "sharpen_seconds": round(sharpen_s, 1),
    }

    # For covers: one calm frame whole, and the owner cut out of it. The
    # look's frames are let go first: the portrait model needs about 8 GB of
    # memory.
    still = None
    if args.cutout or args.still:
        pick = calm_frame(points)
        still = (pick, hd[pick].copy(), points[pick])
    del hd, points
    if still is not None and args.still:
        try:
            result["still"], result["still_face"] = write_still(still[1], os.path.abspath(args.still), still[2])
            log(f"still: frame {still[0]}")
        except (Exception, SystemExit) as error:  # noqa: BLE001 - an extra; the look still counts
            result["still_error"] = str(error).replace("presenter: ", "")[:200]
            log(f"still failed: {result['still_error']}")
    if still is not None and args.cutout:
        try:
            result["cutout"], cutout_face = cut_out(still[1], os.path.abspath(args.cutout), still[2], args.root)
            if cutout_face is not None:
                result["cutout_face"] = cutout_face
            log(f"cut-out: frame {still[0]}")
        except (Exception, SystemExit) as error:  # noqa: BLE001 - an extra; the look still counts
            result["cutout_error"] = str(error).replace("presenter: ", "")[:200]
            log(f"cut-out failed: {result['cutout_error']}")
    del still

    # The 16:9 close-up for long videos: the same clip, cut around the face.
    if args.wide_hd and args.wide_data:
        try:
            soften = softener() if args.blur else None
            ww, wh, wx, wy = window(width, height, centre, 16 / 9, 0.48, head)
            frames = cut_window(source, seconds, ww, wh, wx, wy, os.path.abspath(args.wide_hd) + ".crop.mp4")
            log(f"wide look: {len(frames)} frames, {ww}x{wh} cut from {width}x{height}")
            build_look(torch, models, frames, os.path.abspath(args.wide_hd), os.path.abspath(args.wide_data), HEIGHT, WIDTH, soften, "wide look")
            result["wide"] = [ww, wh]
        except (Exception, SystemExit) as error:  # noqa: BLE001 - an extra; the look still counts
            result["wide_error"] = str(error).replace("presenter: ", "")[:200]
            log(f"wide look failed: {result['wide_error']}")

    result["total_seconds"] = round(time.time() - started, 1)
    print(json.dumps(result))


def write_still(picture, path, points):
    """A picture whole as a JPEG, for covers (no camera data is kept). Returns
    its size [width, height] and where the face is in it."""
    h, w = picture.shape[:2]
    if not cv2.imwrite(path, picture, [cv2.IMWRITE_JPEG_QUALITY, STILL_QUALITY]):
        raise SystemExit("presenter: could not write the still")
    return [int(w), int(h)], face_place(points, w, h)


def read_photo(path):
    """A photo as the camera meant it to be seen: turned upright from its
    EXIF orientation (OpenCV alone may not), on white where it is
    transparent, and at most PHOTO_MAX_SIDE pixels on its long side (never
    enlarged). Returns BGR pixels, as OpenCV uses."""
    from PIL import Image, ImageOps

    try:
        with Image.open(path) as image:
            image = ImageOps.exif_transpose(image)
            if image.mode in ("RGBA", "LA", "PA") or (image.mode == "P" and "transparency" in image.info):
                rgba = image.convert("RGBA")
                image = Image.alpha_composite(Image.new("RGBA", rgba.size, (255, 255, 255, 255)), rgba)
            rgb = np.asarray(image.convert("RGB"))
    except (OSError, ValueError, Image.DecompressionBombError) as error:
        log(f"photo not read: {type(error).__name__}")
        raise SystemExit("presenter: the photo's file could not be read (use a JPEG, PNG or WebP picture)") from None
    picture = cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)
    h, w = picture.shape[:2]
    if max(h, w) < PHOTO_MIN_SIDE:
        raise SystemExit(f"presenter: the photo is too small (under {PHOTO_MIN_SIDE} pixels on its long side)")
    scale = PHOTO_MAX_SIDE / max(h, w)
    if scale < 1:
        size = (max(1, int(round(w * scale))), max(1, int(round(h * scale))))
        picture = cv2.resize(picture, size, interpolation=cv2.INTER_AREA)
    return picture


def photo(args):
    """A photo of the owner prepared for covers (see the usage above)."""
    source, still_path = os.path.abspath(args.source), os.path.abspath(args.still)
    cutout_path = os.path.abspath(args.cutout) if args.cutout else ""
    setup_torch(args.root)
    started = time.time()
    picture = read_photo(source)
    h, w = picture.shape[:2]
    log(f"photo: {w}x{h}")
    detector, aligner = face_models(args.root)
    # Half size first (as for the looks), then full size for a small face.
    box = find_face(detector, picture) if min(h, w) >= 720 else None
    if box is None:
        box = find_face(detector, picture, shrink=1)
    if box is None:
        raise SystemExit("presenter: no face found in the photo")
    points = face_points(aligner, picture, box)
    del detector, aligner
    if face_place(points, w, h)["size"] < FACE_MIN_SHARE:
        raise SystemExit("presenter: the face is too small in the photo (use one taken closer)")
    result = {}
    result["still"], result["still_face"] = write_still(picture, still_path, points)
    if cutout_path:
        try:
            result["cutout"], cutout_face = cut_out(picture, cutout_path, points, args.root)
            if cutout_face is not None:
                result["cutout_face"] = cutout_face
            log("cut-out: made")
        except (Exception, SystemExit) as error:  # noqa: BLE001 - an extra; the photo still counts
            result["cutout_error"] = str(error).replace("presenter: ", "")[:200]
            log(f"cut-out failed: {result['cutout_error']}")
    result["total_seconds"] = round(time.time() - started, 1)
    print(json.dumps(result))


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


AUDIO_FPS = 50  # Whisper's feature frames a second
AUDIO_LEFT = AUDIO_RIGHT = 2  # MuseTalk 1.5: frames of sound either side of each picture frame


def encode_voice(torch, audio, whisper, wav, fps):
    """The whole voice through Whisper's encoder, padded as MuseTalk pads it,
    so every part hears the same features at its edges as the frames next to
    it. Returns the features and the number of frames the voice spans."""
    features, samples = audio.get_audio_feature(wav)
    layers = []
    with torch.no_grad():
        for feature in features:
            feature = feature.to(device=whisper.device, dtype=torch.float32)
            layers.append(torch.stack(whisper.encoder(feature, output_hidden_states=True).hidden_states, dim=2))
    feats = torch.cat(layers, dim=1)[:, : int(np.floor(samples / 16000 * AUDIO_FPS))]
    pad = int(np.ceil(AUDIO_FPS / fps))
    feats = torch.cat([torch.zeros_like(feats[:, : pad * AUDIO_LEFT]), feats, torch.zeros_like(feats[:, : pad * 3 * AUDIO_RIGHT])], 1)
    return feats, int(np.floor(samples / 16000 * fps))


def voice_chunks(torch, feats, fps, start, end):
    """MuseTalk's audio prompt for frames start..end (end not included) at fps."""
    per_frame = 2 * (AUDIO_LEFT + AUDIO_RIGHT + 1)
    step = AUDIO_FPS / fps
    clips = []
    for i in range(start, end):
        at = int(np.floor(i * step))
        clip = feats[:, at: at + per_frame]
        if clip.shape[1] < per_frame:  # past the end: silence
            clip = torch.cat([clip, torch.zeros_like(feats[:, : per_frame - clip.shape[1]])], 1)
        clips.append(clip)
    if not clips:
        return None
    prompts = torch.cat(clips, dim=0)  # frames, 10, layers, 384
    return prompts.reshape(prompts.shape[0], -1, prompts.shape[-1])


def lipsync(args):
    hd_path, data_path, voice, out = (os.path.abspath(p) for p in (args.hd, args.data, args.voice, args.out))
    torch = setup_torch(args.root)
    from transformers import WhisperModel

    from musetalk.models.unet import PositionalEncoding, UNet
    from musetalk.models.vae import VAE
    from musetalk.utils.audio_processor import AudioProcessor
    from musetalk.utils.blending import get_image_blending

    from fast import Faces

    started = time.time()
    fps = args.fps
    if fps <= 0 or args.start < 0 or (args.end <= args.start and not args.until_voice):
        raise SystemExit("presenter: the part's frames are not valid")
    if args.kind == "circle" and args.circle_size < 16:
        raise SystemExit("presenter: the circle's size is missing")
    look = load_data(data_path)
    frames = read_frames(hd_path)
    if len(frames) != len(look["boxes"]):
        raise SystemExit("presenter: the look's video and face data do not match; prepare the look again")

    # The voice as 16 kHz mono, padded with silence to the video's length.
    wav = out + ".voice.wav"
    pad = ["-af", f"apad=whole_dur={args.seconds:.3f}"] if args.seconds > 0 else []
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", voice, "-vn", "-ac", "1", "-ar", "16000", *pad, wav], check=True)

    device = pick_device(torch)
    vae = VAE(model_path="./models/sd-vae", resized_img=256)
    vae.vae.to(device)
    unet = UNet(unet_config="./models/musetalkV15/musetalk.json", model_path="./models/musetalkV15/unet.pth",
                device=device)
    positions = PositionalEncoding(d_model=384).to(device)
    audio = AudioProcessor(feature_extractor_path="./models/whisper")
    whisper = WhisperModel.from_pretrained("./models/whisper").eval().to(device)
    feats, voice_frames = encode_voice(torch, audio, whisper, wav, fps)
    os.remove(wav)
    del whisper
    # The mouths: on a graphics card with PyTorch; on the CPU with OpenVINO
    # when it matches PyTorch, PyTorch otherwise (fast.py).
    make_faces = Faces(torch, unet, vae, args.root, BATCH, log, device=device)
    # The last part runs to the end of the voice, whatever its length.
    end = max(args.end, voice_frames) if args.until_voice else args.end
    chunks = voice_chunks(torch, feats, fps, args.start, end)
    del feats
    if chunks is None:
        raise SystemExit("presenter: the part has no frames")
    count = len(chunks)
    log(f"lip-sync: frames {args.start}-{end} at {fps} a second ({count} to make, {args.kind})")

    sharpen = None
    if args.kind == "full":
        from sr import load_sr, sr_image

        net = load_sr(os.path.join(args.root, "esrgan", "realesr-general-x4v3.pth"), DENOISE).to(device)
        sharpen = lambda face: sr_image(net, face)  # noqa: E731

    # The clip forwards then backwards, by time from the start of the video,
    # so parts at different frame rates join without a jump.
    order = list(range(len(frames))) + list(range(len(frames) - 1, -1, -1))
    look_fps = look["fps"]
    latents = torch.from_numpy(look["latents"]).to(device)
    height, width = frames[0].shape[:2]
    cx, cy, side = look["circle"]
    if args.kind == "circle":
        side = max(16, min(side, width - cx, height - cy))
        enc = encoder(out, args.circle_size, args.circle_size, crf=16, fps=fps)
    else:
        enc = encoder(out, width, height, crf=14, fps=fps)
    t_model = t_paste = 0.0
    for at in range(0, count, BATCH):
        frame_numbers = range(args.start + at, args.start + min(at + BATCH, count))
        index = [order[int(np.floor(n / fps * look_fps + 1e-6)) % len(order)] for n in frame_numbers]
        ta = time.time()
        with torch.no_grad():
            sound = positions(chunks[at:at + len(index)])
        faces = make_faces(latents[index], sound)
        tb = time.time()
        for k, fi in enumerate(index):
            x1, y1, x2, y2 = (int(v) for v in look["boxes"][fi])
            face = cv2.resize(faces[k], (x2 - x1, y2 - y1), interpolation=cv2.INTER_LANCZOS4)
            if sharpen is not None:
                # The mouth is drawn at 256 px: on full-screen frames it is
                # sharpened like the look, so it matches the rest of the face.
                big = cv2.resize(sharpen(faces[k]), (x2 - x1, y2 - y1), interpolation=cv2.INTER_AREA)
                face = cv2.addWeighted(big, 1 - TEXTURE, face, TEXTURE, 0)
            frame = get_image_blending(frames[fi], face, [x1, y1, x2, y2], look["masks"][fi],
                                       [int(v) for v in look["crop_boxes"][fi]])
            if args.kind == "circle":
                frame = cv2.resize(frame[cy:cy + side, cx:cx + side], (args.circle_size, args.circle_size), interpolation=cv2.INTER_AREA)
            enc.stdin.write(np.ascontiguousarray(frame).tobytes())
        t_model += tb - ta
        t_paste += time.time() - tb
        done = at + len(index)
        if (at // BATCH) % 25 == 0:
            log(f"  {done}/{count} frames, {(time.time() - started) / done:.2f} s a frame")
    enc.stdin.close()
    if enc.wait() != 0:
        raise SystemExit("presenter: could not write the lip-synced video")
    print(json.dumps({
        "frames": count,
        "start": args.start,
        "end": args.start + count,
        "fps": fps,
        "seconds": round(count / fps, 3),
        "model_seconds": round(t_model, 1),
        "paste_seconds": round(t_paste, 1),
        "total_seconds": round(time.time() - started, 1),
        "engine": make_faces.engine,
        "device": device.type,
    }))


def convert(args):
    """Prepares the faster engine (fast.py) for this job: converts MuseTalk's
    networks once and checks them against PyTorch. Never fails the set-up:
    without it, the lip-sync runs on PyTorch as before."""
    try:
        torch = setup_torch(args.root)
        from musetalk.models.unet import UNet
        from musetalk.models.vae import VAE

        from fast import convert as convert_networks

        vae = VAE(model_path="./models/sd-vae", resized_img=256)
        unet = UNet(unet_config="./models/musetalkV15/musetalk.json", model_path="./models/musetalkV15/unet.pth",
                    device=torch.device("cpu"))
        summary = convert_networks(torch, unet, vae, args.root, BATCH, log)
    except Exception as error:  # noqa: BLE001 - optional: PyTorch is used without it
        summary = {"ok": False, "error": str(error)[:200]}
        log(f"faster engine not prepared: {summary['error']}")
    print(json.dumps(summary))


def bench(args):
    """Times the lip-sync's models on this machine with random numbers (no
    one's look or voice): MuseTalk's two networks for a batch, and the
    sharpener for one mouth. Used to test a graphics-card provider."""
    torch = setup_torch(args.root)
    from musetalk.models.unet import PositionalEncoding, UNet
    from musetalk.models.vae import VAE

    from fast import Faces
    from sr import load_sr, sr_image

    device = pick_device(torch)
    started = time.time()
    vae = VAE(model_path="./models/sd-vae", resized_img=256)
    vae.vae.to(device)
    unet = UNet(unet_config="./models/musetalkV15/musetalk.json", model_path="./models/musetalkV15/unet.pth", device=device)
    positions = PositionalEncoding(d_model=384).to(device)
    make_faces = Faces(torch, unet, vae, args.root, BATCH, log, device=device)
    net = load_sr(os.path.join(args.root, "esrgan", "realesr-general-x4v3.pth"), DENOISE).to(device)
    loaded = time.time() - started
    generator = torch.Generator().manual_seed(7)
    latents = torch.randn(BATCH, 8, 32, 32, generator=generator).to(device)
    sound = torch.randn(BATCH, 50, 384, generator=generator).to(device)
    with torch.no_grad():
        prompt = positions(sound)
    make_faces(latents, prompt)  # the first batch warms up
    rounds = max(1, args.rounds)
    t0 = time.time()
    for _ in range(rounds):
        faces = make_faces(latents, prompt)
    model = (time.time() - t0) / (rounds * BATCH)
    t1 = time.time()
    for k in range(min(4, len(faces))):
        sr_image(net, faces[k])
    sharpen = (time.time() - t1) / min(4, len(faces))
    card = torch.cuda.get_device_name(0) if device.type == "cuda" else "CPU"
    print(json.dumps({
        "bench": True, "device": device.type, "card": card, "engine": make_faces.engine, "batch": BATCH,
        "load_seconds": round(loaded, 1), "model_seconds_a_frame": round(model, 4), "sharpen_seconds_a_mouth": round(sharpen, 4),
    }))


def check(args):
    """Imports everything prepare, photo and lipsync use, so the set-up step
    finds a missing package before a video needs it."""
    setup_torch(args.root)
    import diffusers  # noqa: F401
    import librosa  # noqa: F401
    import mediapipe  # noqa: F401
    import onnxruntime  # noqa: F401
    from PIL import Image, ImageOps  # noqa: F401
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
    p.add_argument("--wide-hd", default="")
    p.add_argument("--wide-data", default="")
    p.add_argument("--cutout", default="")
    p.add_argument("--still", default="")
    p.add_argument("--blur", action="store_true")
    p.add_argument("--max-seconds", type=float, default=8.0)
    f = sub.add_parser("photo")
    f.add_argument("--root", required=True)
    f.add_argument("--source", required=True)
    f.add_argument("--still", required=True)
    f.add_argument("--cutout", default="")
    s = sub.add_parser("lipsync")
    s.add_argument("--root", required=True)
    s.add_argument("--hd", required=True)
    s.add_argument("--data", required=True)
    s.add_argument("--voice", required=True)
    s.add_argument("--out", required=True)
    s.add_argument("--start", type=int, required=True)
    s.add_argument("--end", type=int, required=True)
    s.add_argument("--fps", type=int, required=True)
    s.add_argument("--kind", choices=["full", "circle"], required=True)
    s.add_argument("--circle-size", type=int, default=0)
    s.add_argument("--seconds", type=float, default=0.0)
    s.add_argument("--until-voice", action="store_true")
    c = sub.add_parser("check")
    c.add_argument("--root", required=True)
    v = sub.add_parser("convert")
    v.add_argument("--root", required=True)
    b = sub.add_parser("bench")
    b.add_argument("--root", required=True)
    b.add_argument("--rounds", type=int, default=10)
    args = parser.parse_args()
    args.root = os.path.abspath(args.root)
    if args.command == "check":
        check(args)
    elif args.command == "bench":
        bench(args)
    elif args.command == "convert":
        convert(args)
    elif args.command == "prepare":
        prepare(args)
    elif args.command == "photo":
        photo(args)
    else:
        lipsync(args)
    return 0


if __name__ == "__main__":
    sys.exit(main())

"""MuseTalk's two networks (the mouth and the picture decoder) run by OpenVINO.

OpenVINO (Apache 2.0) is Intel's engine for running a model on a CPU. It runs
the same model with the same weights as PyTorch, in full precision (f32), but
as one graph tuned for the processor, which is faster on GitHub's runners.

It is used only when it gives the same pictures:
  - the set-up converts the networks once per job (`presenter.py convert`),
    checks the converted networks against PyTorch on test inputs and marks
    them ready;
  - each lip-sync part makes its first batch with both engines and compares
    the faces; when they differ (beyond rounding), or OpenVINO is missing or
    fails at any point, the part carries on with PyTorch.
So the lip-sync never looks different because of it; at worst it is as slow
as before. PRESENTER_ENGINE=torch turns it off.

Only public model files are converted: nothing of the owner's is involved.
"""
import gc
import json
import os
import time

import numpy as np

# The faces of a first batch may differ between the engines by rounding only:
# on average at most this many levels of 0 to 255, and no pixel by more than
# PIXEL_LIMIT (both far below anything visible).
MEAN_LIMIT = 0.5
PIXEL_LIMIT = 16
LATENT_SHAPE = (8, 32, 32)  # MuseTalk 1.5: the masked and the reference face, 4 channels each
SOUND_SHAPE = (50, 384)  # 10 Whisper frames x 5 layers, 384 values each
VERSION = 1


def _paths(root, batch):
    folder = os.path.join(root, "openvino")
    return {
        "folder": folder,
        "mouth": os.path.join(folder, f"mouth-b{batch}.xml"),
        "picture": os.path.join(folder, f"picture-b{batch}.xml"),
        "ready": os.path.join(folder, f".ready-b{batch}"),
    }


def _wrappers(torch, unet, vae):
    """The two networks as plain modules: tensors in, tensors out."""

    class Mouth(torch.nn.Module):
        def __init__(self, net):
            super().__init__()
            self.net = net
            self.register_buffer("step", torch.tensor([0]))

        def forward(self, latents, sound):
            return self.net(latents, self.step, encoder_hidden_states=sound, return_dict=False)[0]

    class Picture(torch.nn.Module):
        def __init__(self, model, scale):
            super().__init__()
            self.model = model
            self.scale = scale

        def forward(self, latents):
            image = self.model.decode(latents / self.scale, return_dict=False)[0]
            return (image / 2 + 0.5).clamp(0, 1)

    return Mouth(unet.model).eval(), Picture(vae.vae, vae.scaling_factor).eval()


def _to_faces(image):
    """Decoder output (batch, 3, 256, 256, 0..1) to BGR faces, as MuseTalk's decode_latents."""
    image = np.transpose(np.asarray(image, dtype=np.float32), (0, 2, 3, 1))
    return (image * 255).round().astype("uint8")[..., ::-1]


def _threads():
    return int(os.environ.get("PRESENTER_THREADS", str(os.cpu_count() or 4)))


def _compile(core, path):
    return core.compile_model(path, "CPU", {
        "INFERENCE_PRECISION_HINT": "f32",
        "PERFORMANCE_HINT": "LATENCY",
        "INFERENCE_NUM_THREADS": _threads(),
    })


def _difference(want, got):
    diff = np.abs(want.astype(np.int16) - got.astype(np.int16))
    return float(diff.mean()), int(diff.max())


def convert(torch, unet, vae, root, batch, log):
    """Converts both networks for this batch size and checks them against
    PyTorch on test inputs. Returns a summary; marks them ready only if they
    match."""
    import openvino as ov

    paths = _paths(root, batch)
    os.makedirs(paths["folder"], exist_ok=True)
    if os.path.exists(paths["ready"]):
        os.remove(paths["ready"])
    started = time.time()
    mouth, picture = _wrappers(torch, unet, vae)
    latents = torch.zeros((batch, *LATENT_SHAPE))
    sound = torch.zeros((batch, *SOUND_SHAPE))
    with torch.no_grad():
        model = ov.convert_model(mouth, example_input=(latents, sound))
        ov.save_model(model, paths["mouth"], compress_to_fp16=False)
        del model
        gc.collect()
        model = ov.convert_model(picture, example_input=(torch.zeros((batch, 4, *LATENT_SHAPE[1:])),))
        ov.save_model(model, paths["picture"], compress_to_fp16=False)
        del model
        gc.collect()
    converted = time.time() - started

    # Test inputs shaped like real ones: random sound and latents of the
    # usual size (a real face's latents are not needed to compare engines).
    generator = torch.Generator().manual_seed(7)
    latents = torch.randn((batch, *LATENT_SHAPE), generator=generator)
    sound = torch.randn((batch, *SOUND_SHAPE), generator=generator)
    with torch.no_grad():
        want = _to_faces(picture(mouth(latents, sound)).numpy())
    core = ov.Core()
    mouth_ov, picture_ov = _compile(core, paths["mouth"]), _compile(core, paths["picture"])
    predicted = mouth_ov([latents.numpy(), sound.numpy()])[0]
    got = _to_faces(picture_ov([predicted])[0])
    mean, most = _difference(want, got)
    ok = mean <= MEAN_LIMIT and most <= PIXEL_LIMIT
    if ok:
        with open(paths["ready"], "w") as fh:
            json.dump({"version": VERSION, "batch": batch, "mean": mean, "max": most}, fh)
    summary = {"ok": ok, "batch": batch, "convert_seconds": round(converted, 1),
               "total_seconds": round(time.time() - started, 1), "mean_difference": round(mean, 4), "max_difference": most}
    log(f"faster engine: {'ready' if ok else 'differs from PyTorch, not used'} ({json.dumps(summary)})")
    return summary


class Faces:
    """Makes the mouths for a batch of frames: OpenVINO when it is ready and
    matches PyTorch on the part's first batch, PyTorch otherwise."""

    def __init__(self, torch, unet, vae, root, batch, log, device=None):
        self.torch = torch
        self.batch = batch
        self.log = log
        self.mouth, self.picture = _wrappers(torch, unet, vae)
        self.mode = "torch"
        self.engine = "PyTorch"
        if device is not None and device.type != "cpu":
            # A graphics card: PyTorch there (OpenVINO is for the CPU).
            self.mouth.to(device)
            self.picture.to(device)
            self.engine = f"PyTorch ({device.type})"
            return
        if os.environ.get("PRESENTER_ENGINE", "auto").lower() == "torch":
            return
        paths = _paths(root, batch)
        if not os.path.exists(paths["ready"]):
            return
        try:
            import openvino as ov

            core = ov.Core()
            self.mouth_ov = _compile(core, paths["mouth"])
            self.picture_ov = _compile(core, paths["picture"])
            self.mode = "check"
        except Exception as error:  # noqa: BLE001 - any failure: PyTorch as before
            log(f"faster engine not used: {str(error)[:160]}")

    def _with_torch(self, latents, sound):
        with self.torch.no_grad():
            return _to_faces(self.picture(self.mouth(latents, sound)).cpu().numpy())

    def _with_openvino(self, latents, sound):
        n = latents.shape[0]
        lat, snd = latents.numpy(), sound.numpy()
        if n < self.batch:  # the networks are built for full batches: the last is padded
            lat = np.concatenate([lat, np.repeat(lat[-1:], self.batch - n, axis=0)])
            snd = np.concatenate([snd, np.repeat(snd[-1:], self.batch - n, axis=0)])
        predicted = self.mouth_ov([lat, snd])[0]
        return _to_faces(self.picture_ov([predicted])[0])[:n]

    def _give_up(self, why):
        self.mode = "torch"
        self.engine = "PyTorch"
        self.mouth_ov = self.picture_ov = None
        self.log(f"faster engine not used: {why}")

    def __call__(self, latents, sound):
        if self.mode == "torch":
            return self._with_torch(latents, sound)
        if self.mode == "check":
            want = self._with_torch(latents, sound)
            try:
                got = self._with_openvino(latents, sound)
            except Exception as error:  # noqa: BLE001
                self._give_up(str(error)[:160])
                return want
            mean, most = _difference(want, got)
            if mean <= MEAN_LIMIT and most <= PIXEL_LIMIT:
                self.mode = "openvino"
                self.engine = "OpenVINO"
                self.log(f"faster engine in use (first batch matches PyTorch: {mean:.3f} on average, {most} at most)")
            else:
                self._give_up(f"its first batch differs from PyTorch ({mean:.3f} on average, {most} at most)")
            return want
        # PyTorch stays loaded, so a failure mid-part carries on with it.
        try:
            return self._with_openvino(latents, sound)
        except Exception as error:  # noqa: BLE001
            self._give_up(f"it failed mid-part ({str(error)[:160]})")
            return self._with_torch(latents, sound)

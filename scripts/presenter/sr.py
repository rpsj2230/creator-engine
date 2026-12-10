"""Sharpening with Real-ESRGAN general x4 v3 (BSD-3-Clause weights), on the CPU
(or a graphics card, for the lip-sync on Modal, Kaggle or Colab).

The network's layout (SRVGGNetCompact) is written out here so no extra package
is needed. Used when a look is prepared (every frame of the clip, once) and
when a video is made (the new mouth on full-screen frames, so it is as sharp
as the rest of the face).
"""
import os

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F


class SRVGGNetCompact(nn.Module):
    """Same layout as the published weights."""

    def __init__(self, num_feat=64, num_conv=32, upscale=4):
        super().__init__()
        self.upscale = upscale
        body = [nn.Conv2d(3, num_feat, 3, 1, 1), nn.PReLU(num_parameters=num_feat)]
        for _ in range(num_conv):
            body += [nn.Conv2d(num_feat, num_feat, 3, 1, 1), nn.PReLU(num_parameters=num_feat)]
        body.append(nn.Conv2d(num_feat, 3 * upscale * upscale, 3, 1, 1))
        self.body = nn.ModuleList(body)
        self.upsampler = nn.PixelShuffle(upscale)

    def forward(self, x):
        out = x
        for layer in self.body:
            out = layer(out)
        return self.upsampler(out) + F.interpolate(x, scale_factor=self.upscale, mode="nearest")


def _params(path):
    st = torch.load(path, map_location="cpu", weights_only=True)
    return st.get("params", st.get("params_ema", st))


def load_sr(weights, denoise=0.2):
    """denoise: 1 = smooth like the base model, 0 = keep all texture (Real-ESRGAN's own
    'denoise strength': the weights of the two published models are mixed)."""
    net = SRVGGNetCompact()
    state = _params(weights)
    wdn = weights.replace("realesr-general-x4v3", "realesr-general-wdn-x4v3")
    if denoise < 1 and os.path.exists(wdn):
        weak = _params(wdn)
        state = {k: denoise * v + (1 - denoise) * weak[k] for k, v in state.items()}
    net.load_state_dict(state)
    return net.eval()


def sr_image(net, bgr, tile=360, pad=10):
    """Upscale a BGR uint8 image 4x, in overlapping tiles so memory stays small."""
    device = next(net.parameters()).device
    img = torch.from_numpy(bgr[:, :, ::-1].astype(np.float32) / 255.0).permute(2, 0, 1)[None].to(device)
    _, _, h, w = img.shape
    s = net.upscale
    out = torch.zeros(1, 3, h * s, w * s, device=device)
    for y in range(0, h, tile):
        for x in range(0, w, tile):
            y0, x0 = max(0, y - pad), max(0, x - pad)
            y1, x1 = min(h, y + tile + pad), min(w, x + tile + pad)
            with torch.no_grad():
                o = net(img[:, :, y0:y1, x0:x1])
            ty1, tx1 = min(h, y + tile), min(w, x + tile)
            out[:, :, y * s:ty1 * s, x * s:tx1 * s] = o[:, :, (y - y0) * s:(ty1 - y0) * s, (x - x0) * s:(tx1 - x0) * s]
    return (out[0].clamp(0, 1).permute(1, 2, 0).cpu().numpy()[:, :, ::-1] * 255.0).round().astype(np.uint8)

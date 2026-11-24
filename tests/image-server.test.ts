import { readFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { decodeRgba, encodePng, previewOn, squareIcon, thumbDataUrl } from "@/lib/media/image-server";
import { analyseLogo, planVariants, recolour, visibleBounds } from "@/lib/media/logo-pixels";

const logo = readFileSync(path.resolve(import.meta.dirname, "../public/logo-mask.png"));

describe("making logo versions on the server", () => {
  it("reads a real transparent logo and decides what can be made from it", async () => {
    const image = await decodeRgba(logo);
    expect(image.width).toBeGreaterThan(100);
    expect(image.data.length).toBe(image.width * image.height * 4);
    const facts = analyseLogo(image.data);
    expect(facts.transparent).toBeGreaterThan(0.3);
    expect(facts.singleColour).toBeGreaterThan(0.9);
    const plan = planVariants(facts);
    expect(plan.icon).toBe("make");
    expect([plan.onDark, plan.onLight].sort()).toEqual(["make", "same"]);
  });

  it("draws a recoloured copy that keeps the logo's exact shape", async () => {
    const image = await decodeRgba(logo);
    const png = await encodePng({ ...image, data: recolour(image.data, [4, 5, 12]) });
    const back = await decodeRgba(png);
    expect([back.width, back.height]).toEqual([image.width, image.height]);
    let visible = 0;
    for (let i = 0; i < back.data.length; i += 4) {
      expect(back.data[i + 3]).toBe(image.data[i + 3]); // same transparency, pixel for pixel
      if (back.data[i + 3] > 40) {
        visible++;
        expect([back.data[i], back.data[i + 1], back.data[i + 2]]).toEqual([4, 5, 12]);
      }
    }
    expect(visible).toBeGreaterThan(1000);
  });

  it("makes a square icon with the logo centred and room around it", async () => {
    const image = await decodeRgba(logo);
    const icon = await squareIcon(image, visibleBounds(image.data, image.width, image.height)!);
    const meta = await sharp(icon).metadata();
    expect([meta.width, meta.height, meta.hasAlpha]).toEqual([1024, 1024, true]);
    const square = await decodeRgba(icon, 1024);
    const box = visibleBounds(square.data, 1024, 1024)!;
    // Centred, and not touching the edges.
    expect(Math.abs(box.x - (1024 - box.x - box.w))).toBeLessThanOrEqual(2);
    expect(Math.abs(box.y - (1024 - box.y - box.h))).toBeLessThanOrEqual(2);
    expect(box.x).toBeGreaterThan(60);
    expect(Math.max(box.w, box.h)).toBeGreaterThan(700);
  });

  it("makes a small copy for a model to look at, and a preview on a background", async () => {
    const thumb = await thumbDataUrl(logo, 256);
    expect(thumb).toMatch(/^data:image\/jpeg;base64,/);
    expect(thumb.length).toBeLessThan(60_000);
    expect(await previewOn(logo, "#04050c", 200)).toMatch(/^data:image\/png;base64,/);
  });
});

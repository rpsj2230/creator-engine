import { describe, expect, it } from "vitest";
import { FRAME_SIZES, watermarkBox, watermarkCssPercent } from "@/lib/brand-kit/overlay";

const vertical = FRAME_SIZES.vertical; // 1080 x 1920
const base = { scale: 0.14, margin: 0.04 };

describe("watermarkBox", () => {
  it("places a square logo in the bottom-right with the right size and margin", () => {
    const box = watermarkBox(vertical, 1, { ...base, position: "bottom_right" });
    expect(box.width).toBe(151); // round(1080 * 0.14)
    expect(box.height).toBe(151);
    const margin = Math.round(1080 * 0.04); // 43
    expect(box.x).toBe(1080 - 151 - margin);
    expect(box.y).toBe(1920 - 151 - margin);
  });

  it("puts the logo in each corner", () => {
    expect(watermarkBox(vertical, 1, { ...base, position: "top_left" })).toMatchObject({ x: 43, y: 43 });
    const tr = watermarkBox(vertical, 1, { ...base, position: "top_right" });
    expect(tr.y).toBe(43);
    expect(tr.x).toBeGreaterThan(500);
  });

  it("respects a non-square logo's aspect ratio", () => {
    const box = watermarkBox(vertical, 0.3, { ...base, position: "bottom_right" });
    expect(box.height).toBe(Math.round(box.width * 0.3));
  });

  it("clamps an oversized scale so the mark can never leave the frame", () => {
    const box = watermarkBox(vertical, 1, { scale: 5, margin: 0, position: "bottom_right" });
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.width).toBeLessThanOrEqual(vertical.width);
  });
});

describe("watermarkCssPercent", () => {
  it("maps settings to CSS sides and percentages", () => {
    const css = watermarkCssPercent(1, { scale: 0.14, margin: 0.04, position: "bottom_right" });
    expect(css).toMatchObject({ widthPct: 14, insetX: 4, side: "right", vertical: "bottom" });
  });
});

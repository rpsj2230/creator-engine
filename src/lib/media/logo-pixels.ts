// Working out, from a logo's pixels, which versions of it can be made safely.
// Pure functions over RGBA pixel data, so they are tested without a browser.

export type LogoFacts = {
  // Share of pixels that are see-through (0..1). A logo on a solid background has almost none.
  transparent: number;
  // Share of visible pixels close to the logo's main colour (0..1).
  singleColour: number;
  // Average lightness of the visible pixels, 0 (black) to 1 (white).
  lightness: number;
};

const VISIBLE = 40; // alpha above this counts as part of the logo

export function analyseLogo(data: Uint8ClampedArray): LogoFacts {
  const total = data.length / 4;
  let visible = 0;
  let r = 0;
  let g = 0;
  let b = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] <= VISIBLE) continue;
    visible++;
    r += data[i];
    g += data[i + 1];
    b += data[i + 2];
  }
  if (visible === 0) return { transparent: 1, singleColour: 0, lightness: 0 };
  const mr = r / visible;
  const mg = g / visible;
  const mb = b / visible;
  let near = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] <= VISIBLE) continue;
    const d = Math.abs(data[i] - mr) + Math.abs(data[i + 1] - mg) + Math.abs(data[i + 2] - mb);
    if (d < 90) near++;
  }
  return { transparent: 1 - visible / total, singleColour: near / visible, lightness: (0.2126 * mr + 0.7152 * mg + 0.0722 * mb) / 255 };
}

// The same shape in one flat colour (the see-through parts stay see-through).
export function recolour(data: Uint8ClampedArray, colour: [number, number, number]): Uint8ClampedArray {
  const out = new Uint8ClampedArray(data.length);
  for (let i = 0; i < data.length; i += 4) {
    out[i] = colour[0];
    out[i + 1] = colour[1];
    out[i + 2] = colour[2];
    out[i + 3] = data[i + 3];
  }
  return out;
}

// The smallest box that holds every visible pixel, or null for an empty image.
export function visibleBounds(data: Uint8ClampedArray, width: number, height: number): { x: number; y: number; w: number; h: number } | null {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] > VISIBLE) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  return maxX < 0 ? null : { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

export type VariantPlan = {
  // "make" = draw a recoloured copy, "same" = the logo already suits it, "skip" = cannot be made safely.
  onDark: "make" | "same" | "skip";
  onLight: "make" | "same" | "skip";
  icon: "make" | "skip";
  note: string;
};

// What to do for each version. A logo is only redrawn in one flat colour when
// it is one colour to begin with: flattening a logo with several colours would
// lose its detail, so that kind is used as it is.
export function planVariants(facts: LogoFacts): VariantPlan {
  if (facts.transparent < 0.03) {
    return { onDark: "skip", onLight: "skip", icon: "skip", note: "Your logo has a solid background, so light and dark versions cannot be made from it. Upload a PNG with a transparent background and press the button again." };
  }
  if (facts.singleColour < 0.9) {
    return { onDark: "same", onLight: "same", icon: "make", note: "Your logo has several colours, so it is used as it is on both dark and light backgrounds; recolouring it would lose its detail." };
  }
  if (facts.lightness > 0.55) return { onDark: "same", onLight: "make", icon: "make", note: "Your logo is light, so it is used as it is on dark backgrounds, and a dark copy was made for light backgrounds." };
  return { onDark: "make", onLight: "same", icon: "make", note: "Your logo is dark, so it is used as it is on light backgrounds, and a white copy was made for dark backgrounds." };
}

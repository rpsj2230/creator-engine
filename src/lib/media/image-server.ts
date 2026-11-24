import "server-only";
import sharp from "sharp";

// Reading and writing image pixels on the server, for work that would
// otherwise need a browser: making logo versions and small copies of images
// for an AI model to look at.

export type Rgba = { data: Uint8ClampedArray; width: number; height: number };

// An image as raw RGBA pixels, turned upright and no larger than `maxSide`.
export async function decodeRgba(bytes: ArrayBuffer | Buffer, maxSide = 1400): Promise<Rgba> {
  const { data, info } = await sharp(Buffer.from(bytes as ArrayBuffer))
    .rotate()
    .resize({ width: maxSide, height: maxSide, fit: "inside", withoutEnlargement: true })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength), width: info.width, height: info.height };
}

export async function encodePng(image: Rgba): Promise<Buffer> {
  return sharp(Buffer.from(image.data.buffer, image.data.byteOffset, image.data.byteLength), { raw: { width: image.width, height: image.height, channels: 4 } })
    .png({ compressionLevel: 9 })
    .toBuffer();
}

// A square version of a logo: trimmed to the given box and centred with room around it.
export async function squareIcon(image: Rgba, box: { x: number; y: number; w: number; h: number }, size = 1024): Promise<Buffer> {
  const room = Math.round(size * 0.76);
  const inner = await sharp(Buffer.from(image.data.buffer, image.data.byteOffset, image.data.byteLength), { raw: { width: image.width, height: image.height, channels: 4 } })
    .extract({ left: box.x, top: box.y, width: box.w, height: box.h })
    .resize({ width: room, height: room, fit: "inside" })
    .png()
    .toBuffer();
  const meta = await sharp(inner).metadata();
  const left = Math.round((size - (meta.width ?? room)) / 2);
  const top = Math.round((size - (meta.height ?? room)) / 2);
  return sharp({ create: { width: size, height: size, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: inner, left, top }])
    .png({ compressionLevel: 9 })
    .toBuffer();
}

// A small JPEG copy of an image as a data URL, for a model that can see. A
// see-through image is placed on mid-grey so both light and dark marks show.
export async function thumbDataUrl(bytes: ArrayBuffer | Buffer, maxSide = 768): Promise<string> {
  const jpeg = await sharp(Buffer.from(bytes as ArrayBuffer))
    .rotate()
    .resize({ width: maxSide, height: maxSide, fit: "inside", withoutEnlargement: true })
    .flatten({ background: "#7f7f7f" })
    .jpeg({ quality: 80 })
    .toBuffer();
  return `data:image/jpeg;base64,${jpeg.toString("base64")}`;
}

// A small preview of an image placed on a background colour.
export async function previewOn(bytes: ArrayBuffer | Buffer, background: string, maxSide = 360): Promise<string> {
  const png = await sharp(Buffer.from(bytes as ArrayBuffer))
    .resize({ width: maxSide, height: maxSide, fit: "inside", withoutEnlargement: true })
    .flatten({ background })
    .extend({ top: 24, bottom: 24, left: 24, right: 24, background })
    .png()
    .toBuffer();
  return `data:image/png;base64,${png.toString("base64")}`;
}

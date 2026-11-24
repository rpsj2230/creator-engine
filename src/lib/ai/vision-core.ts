// Describing and tagging media by looking at it. A model that can see is shown
// a small copy of the image (or a frame of the video) and asked what it shows;
// the answer becomes the asset's description and tags, which is how the writer
// and the no-AI matcher later find the right picture for a post. Pure helpers.

export type MediaDescription = { title: string; description: string; tags: string[] };

// Model ids that accept images. Providers do not report this consistently, so
// it is recognised from the name; a model that turns out not to see simply
// fails and the next one is tried.
const SEES = /vision|[-/_.]vl[-/_.\d]|[-/_.]vl$|llava|pixtral|gemini|gemma-3|gpt-4o|gpt-4\.1|gpt-5|o4-mini|claude|llama-3\.2-(11|90)b|llama-4|llama4|qwen2?\.?5?-?vl|qvq|internvl|phi-3\.5-vision|phi-4-multimodal|mistral-(small|medium)-(3|2\d{3})|molmo|minicpm|nova-(lite|pro)|grok.*(vision|-4)|kimi.*vision|glm-4.*v|paligemma|multimodal/i;

export function isVisionModel(modelId: string): boolean {
  return SEES.test(modelId);
}

export function visionPrompt(opts: { kind: "image" | "video"; filename: string; brandName: string; pillars: string[] }): string {
  return [
    `You are cataloguing a media library for the brand "${opts.brandName}"${opts.pillars.length ? `, which posts about: ${opts.pillars.join("; ")}` : ""}.`,
    `Look at this ${opts.kind === "video" ? "frame from a video clip" : "image"} (file name: ${opts.filename}) and describe only what is actually visible.`,
    "Reply with ONE JSON object and nothing else:",
    '{"title": "a plain 3 to 8 word title", "description": "one or two sentences: what it shows, the setting, the mood, and what kind of post it would suit", "tags": ["8 to 14 lowercase keywords"]}',
    "Tags: single words or two-word phrases a person would search for — the subject, objects, place (only if clearly recognisable), setting, mood, colours, and the topics it could illustrate.",
    "Do not guess names of people, and do not invent text or brands you cannot read.",
  ].join("\n");
}

// Tags as the library stores them: lowercase, short, no duplicates.
export function cleanTags(input: unknown, max = 15): string[] {
  const raw = Array.isArray(input) ? input : typeof input === "string" ? input.split(/[,;\n]+/) : [];
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const tag = item.toLowerCase().replace(/^#+/, "").replace(/[^\p{L}\p{M}\p{N}\s-]/gu, "").replace(/\s+/g, " ").trim();
    if (tag.length < 2 || tag.length > 30 || tag.split(" ").length > 3) continue;
    if (!out.includes(tag)) out.push(tag);
    if (out.length >= max) break;
  }
  return out;
}

// Reads the model's reply. Small models wrap JSON in prose or code fences, so
// the first {...} block is taken. Returns null if nothing usable came back.
export function parseVisionReply(text: string): MediaDescription | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>;
  } catch {
    return null;
  }
  const tags = cleanTags(data.tags);
  const description = typeof data.description === "string" ? data.description.replace(/\s+/g, " ").trim().slice(0, 600) : "";
  if (tags.length < 2 && description.length < 10) return null;
  const title = typeof data.title === "string" ? data.title.replace(/\s+/g, " ").trim().slice(0, 120) : "";
  return { title, description, tags };
}

const NOISE = new Set(["img", "image", "photo", "pic", "picture", "video", "clip", "mov", "dsc", "dscn", "pxl", "screenshot", "screen", "shot", "final", "copy", "edit", "edited", "new", "untitled", "whatsapp", "jpeg", "jpg", "png", "mp4", "webp", "heic"]);

// Tags from a file name alone, for when no model that can see is available:
// "Marina-Bay_sunset-2024.jpg" -> ["marina", "bay", "sunset"].
export function filenameTags(filename: string): string[] {
  const base = filename.replace(/\.[a-z0-9]{2,5}$/i, "");
  return cleanTags(
    base
      .split(/[^\p{L}\p{M}]+/u)
      .map((w) => w.toLowerCase())
      .filter((w) => w.length >= 3 && !NOISE.has(w)),
    8,
  );
}

// Whether a title is just a file name (so a described title may replace it).
export function looksLikeFilename(title: string): boolean {
  return /\.[a-z0-9]{2,5}$/i.test(title.trim()) || /^(img|dsc|dscn|pxl|vid|mov|screenshot|whatsapp)[\s_-]?\d/i.test(title.trim()) || /^[\d_\-\s]+$/.test(title.trim());
}

// A thumbnail sent from the browser: a small JPEG/PNG/WebP data URL.
export function validThumb(dataUrl: unknown, maxBytes = 600_000): dataUrl is string {
  return typeof dataUrl === "string" && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(dataUrl) && dataUrl.length <= maxBytes * 1.4;
}

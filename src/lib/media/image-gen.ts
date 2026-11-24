// AI image generation for scenes that have no owner media, via Cloudflare
// Workers AI (a free tier). Used by the render worker: a media-less scene gets a
// generated image instead of a plain branded card. No server-only imports — this
// runs in the worker (Node), gated on CF credentials being present.

export const DEFAULT_IMAGE_MODEL = "@cf/black-forest-labs/flux-1-schnell";

// What a caption is about, as a plain phrase for a picture. A caption is
// written to be read ("Step two: write the exact steps…", "Tell me in the
// comments"), and an image model handed a sentence like that tends to paint
// the sentence itself, as garbled lettering. So list markers, calls to action,
// quotes and punctuation are taken out, leaving the idea.
export function visualIdea(caption: string): string {
  return caption
    .replace(/\s+/g, " ")
    .replace(/^\s*(step|tip|rule|part|day|lesson|mistake|reason)\s+(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s*[:.\-–]\s*/i, "")
    // A call to action is a whole sentence that begins with one of these.
    .replace(/(^|[.?!।]\s*)(tell me|let me know|comment below|follow (me|us|for)|save this|share this|subscribe|swipe|link in bio|dm me)\b[^.?!।]*[.?!।]?/gi, "$1 ")
    .replace(/["'“”‘’«»`*_#@]/g, "")
    .replace(/[.?!।:;,()\[\]{}]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .slice(0, 18)
    .join(" ");
}

// Builds the request for one scene's picture. It asks for a photograph of
// people, places and objects, and describes surfaces as plain rather than
// saying what must not appear: this kind of model has no way to be told "no",
// and naming lettering in the request makes lettering more likely.
export function imagePrompt(caption: string, opts?: { subject?: string }): string {
  const idea = visualIdea(caption);
  const topic = idea.split(" ").length >= 2 ? idea : opts?.subject?.trim() || "modern technology and everyday life";
  return `Candid documentary photograph, 35mm lens, shallow depth of field, natural light, cinematic colour grade, vertical 9:16 frame. The scene shows people, places or everyday objects that illustrate this idea: ${topic}. Screens are dark or softly glowing, and every wall and surface in the scene is plain and unmarked.`;
}

export function cloudflareImageUrl(accountId: string, model: string): string {
  return `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${model}`;
}

// Calls Cloudflare Workers AI and returns PNG bytes. Some models return raw
// image bytes; others (e.g. Flux) return JSON with a base64 image — both handled.
export async function generateImage(opts: {
  accountId: string;
  token: string;
  prompt: string;
  model?: string;
  signal?: AbortSignal;
}): Promise<Uint8Array> {
  const model = opts.model || DEFAULT_IMAGE_MODEL;
  const res = await fetch(cloudflareImageUrl(opts.accountId, model), {
    method: "POST",
    headers: { Authorization: `Bearer ${opts.token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ prompt: opts.prompt }),
    signal: opts.signal,
  });
  if (!res.ok) throw new Error(`image gen failed: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);

  const contentType = res.headers.get("content-type") ?? "";
  if (contentType.includes("application/json")) {
    const data = (await res.json()) as { result?: { image?: string } };
    const b64 = data.result?.image;
    if (!b64) throw new Error("image gen: no image in response");
    return Uint8Array.from(Buffer.from(b64, "base64"));
  }
  return new Uint8Array(await res.arrayBuffer());
}

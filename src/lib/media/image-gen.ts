// AI image generation for scenes that have no owner media, via Cloudflare
// Workers AI (a free tier). Used by the render worker: a media-less scene gets a
// generated image instead of a plain branded card. No server-only imports — this
// runs in the worker (Node), gated on CF credentials being present.

export const DEFAULT_IMAGE_MODEL = "@cf/black-forest-labs/flux-1-schnell";

// Builds a concise, on-brand prompt from a scene caption.
export function imagePrompt(caption: string, opts?: { subject?: string }): string {
  const topic = caption.replace(/\s+/g, " ").trim() || opts?.subject || "modern technology and lifestyle";
  return `${topic}. Vertical 9:16 social-media visual, cinematic, high detail, clean composition, vibrant, professional lighting, no text, no watermark.`;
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

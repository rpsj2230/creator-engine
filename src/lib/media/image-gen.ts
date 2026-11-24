// AI image generation for scenes that have no owner media, via Cloudflare
// Workers AI (a free tier). Used by the render worker: a media-less scene gets a
// generated image instead of a plain branded card. No server-only imports — this
// runs in the worker (Node), gated on CF credentials being present.

export const DEFAULT_IMAGE_MODEL = "@cf/black-forest-labs/flux-1-schnell";

// What to photograph for a scene. The picture model is never given the
// caption's own sentence: handed words like "Which task would you hand over
// first?", it paints them into the picture as garbled lettering. Instead the
// caption is read for what it is about, and a plain description of people,
// places and objects is requested.
const SUBJECTS: [RegExp, string[]][] = [
  [/\b(inbox|e-?mails?|newsletter|messages?)\b/i, ["a person sorting through messages on a laptop at a tidy desk", "hands on a laptop keyboard beside a cup of coffee"]],
  [/\b(calendar|meetings?|schedule|planner|week(ly)?|deadline|focus time)\b/i, ["a desk with an open paper planner, a pen and a laptop", "a person planning their week at a desk by a window"]],
  [/\b(team|colleagues?|manager|boss|hiring|interview|office)\b/i, ["two colleagues talking at a desk in a modern office", "a small team gathered around a table in a meeting room"]],
  [/\b(money|salary|savings?|invest(ing|ment)?s?|bank|remit(tance)?|tax(es)?|budget|rupees?|dollars?|expenses?|rent|loan)\b/i, ["a person reviewing household finances at a table with a notebook and a calculator", "hands holding a phone above a notebook and a cup of tea on a wooden table"]],
  [/\b(family|parents?|mother|father|kids?|children|home|festival|diwali|wedding)\b/i, ["an Indian family sharing a meal at home in warm light", "a person on a video call with family, smiling, in a living room"]],
  [/\b(singapore|hdb|mrt|city|skyline|commute)\b/i, ["a city skyline at dusk seen across the water", "a commuter standing on a train platform in a modern city"]],
  [/\b(flight|airport|travel(ling)?|visa|passport|abroad|immigration|relocat\w*|moving)\b/i, ["a traveller with a suitcase walking through a bright airport hall", "a person looking out of an aeroplane window at clouds"]],
  [/\b(food|cook(ing)?|kitchen|chai|tea|meal|grocer\w*)\b/i, ["home-cooked Indian food on a table seen from above", "hands preparing a meal in a home kitchen"]],
  [/\b(learn(ing)?|course|stud(y|ying)|skills?|career|certificat\w*|exam)\b/i, ["a person studying with a notebook and a laptop at a desk", "an open notebook with a pen beside a laptop on a wooden desk"]],
  [/\b(phone|apps?|notifications?|whatsapp|social media)\b/i, ["hands holding a smartphone in soft daylight", "a person looking at a phone while sitting on a sofa"]],
  [/\b(ai|agents?|automat\w*|bots?|workflows?|prompts?|models?|tools?|software|code|coding|tech|data|spreadsheets?|reports?)\b/i, ["a focused professional working at a laptop in a modern office at dusk", "a software developer at a desk with two monitors in a quiet room", "hands typing on a laptop keyboard, seen from the side"]],
];

// Used when a caption names nothing that can be pictured; rotated so that
// neighbouring scenes differ.
const GENERAL_SUBJECTS = [
  "a professional working at a laptop by a window in soft daylight",
  "a person writing in a notebook at a tidy wooden desk",
  "two people talking over coffee in a bright cafe",
  "a person walking through a modern city street in the evening",
  "hands holding a cup of tea beside an open laptop",
  "a person thinking, looking out of a large window",
];

// A different angle each time, so two scenes on the same subject do not look alike.
const ANGLES = ["seen from the side", "in a wide shot of the room", "in a close-up", "seen over the shoulder", "in warm evening light", "in cool morning light"];

export function sceneSubject(caption: string, index = 0): string {
  const text = caption.replace(/\s+/g, " ").trim();
  for (const [pattern, subjects] of SUBJECTS) {
    if (pattern.test(text)) return subjects[index % subjects.length];
  }
  return GENERAL_SUBJECTS[index % GENERAL_SUBJECTS.length];
}

// Builds the request for one scene's picture. It asks for a photograph and
// describes surfaces as plain rather than saying what must not appear: this
// kind of model has no way to be told "no", and naming lettering in the
// request makes lettering more likely. `subject` replaces the description
// (used when a caption cannot be read).
export function imagePrompt(caption: string, opts?: { subject?: string; index?: number }): string {
  const index = opts?.index ?? 0;
  const subject = opts?.subject?.trim() || sceneSubject(caption, index);
  return `Candid documentary photograph of ${subject}, ${ANGLES[index % ANGLES.length]}. 35mm lens, shallow depth of field, natural light, cinematic colour grade, vertical 9:16 frame. Screens are dark or softly glowing, and every wall and surface in the scene is plain and unmarked.`;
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

import { describe, expect, it } from "vitest";
import { cleanTags, filenameTags, isPermanentFailure, isVisionModel, looksLikeFilename, orderCandidates, parseVisionReply, validThumb, visionPrompt, visionRank } from "@/lib/ai/vision-core";

describe("isVisionModel", () => {
  it("recognises models that can look at images", () => {
    for (const id of [
      "meta-llama/llama-3.2-11b-vision-instruct:free",
      "meta-llama/llama-4-scout-17b-16e-instruct",
      "google/gemini-2.0-flash-exp:free",
      "qwen/qwen2.5-vl-72b-instruct:free",
      "mistralai/pixtral-12b",
      "microsoft/phi-3.5-vision-instruct",
      "openai/gpt-4o-mini",
      "llava-v1.5-7b",
      "google/gemma-3-27b-it",
    ]) {
      expect(isVisionModel(id), id).toBe(true);
    }
  });
  it("does not mistake text-only models for ones that can see", () => {
    for (const id of ["llama-3.3-70b-versatile", "deepseek/deepseek-r1", "mixtral-8x7b-32768", "meta/llama-3.1-405b-instruct", "qwen/qwen-2.5-72b-instruct", "openai/gpt-oss-120b"]) {
      expect(isVisionModel(id), id).toBe(false);
    }
  });
});

describe("parseVisionReply", () => {
  it("reads a clean reply", () => {
    const r = parseVisionReply('{"title": "Marina Bay at dusk", "description": "The Singapore skyline across the water at sunset.", "tags": ["Singapore", "skyline", "Sunset", "city"]}');
    expect(r).toEqual({ title: "Marina Bay at dusk", description: "The Singapore skyline across the water at sunset.", tags: ["singapore", "skyline", "sunset", "city"] });
  });
  it("finds the JSON inside prose or a code fence", () => {
    const r = parseVisionReply('Sure! Here it is:\n```json\n{"title":"A laptop","description":"A laptop on a wooden desk.","tags":"laptop, desk; work"}\n```\nHope that helps.');
    expect(r?.tags).toEqual(["laptop", "desk", "work"]);
  });
  it("returns nothing for a reply with no usable content", () => {
    expect(parseVisionReply("I cannot see images.")).toBeNull();
    expect(parseVisionReply('{"title": "x"}')).toBeNull();
    expect(parseVisionReply("{not json}")).toBeNull();
  });
});

describe("cleanTags", () => {
  it("lowercases, trims, de-duplicates and caps", () => {
    expect(cleanTags(["#Singapore", " singapore ", "Night  Market", "a", "this is far too long to be a tag at all", "café!"])).toEqual(["singapore", "night market", "café"]);
    expect(cleanTags(Array.from({ length: 30 }, (_, i) => `tag${i}`))).toHaveLength(15);
    expect(cleanTags(null)).toEqual([]);
  });
  it("keeps Hindi tags intact", () => {
    expect(cleanTags(["परिवार", "दिवाली"])).toEqual(["परिवार", "दिवाली"]);
  });
});

describe("without a model that can see", () => {
  it("takes what it can from the file name", () => {
    expect(filenameTags("Marina-Bay_sunset-2024.jpg")).toEqual(["marina", "bay", "sunset"]);
    expect(filenameTags("IMG_20240312_101500.jpg")).toEqual([]);
    expect(filenameTags("WhatsApp Image diwali family dinner.jpeg")).toEqual(["diwali", "family", "dinner"]);
  });
  it("knows a file name from a real title", () => {
    expect(looksLikeFilename("IMG_2045.JPG")).toBe(true);
    expect(looksLikeFilename("pxl_20240101.mp4")).toBe(true);
    expect(looksLikeFilename("Marina Bay at dusk")).toBe(false);
  });
});

describe("the request", () => {
  it("asks only for what is visible, in the shape the app can read", () => {
    const p = visionPrompt({ kind: "video", filename: "clip.mp4", brandName: "The NRI Techie", pillars: ["AI & Automation", "NRI life"] });
    expect(p).toContain("frame from a video clip");
    expect(p).toContain("The NRI Techie");
    expect(p).toContain('"tags"');
    expect(p).toMatch(/Do not guess names of people/);
  });
  it("accepts only a small image preview from the browser", () => {
    expect(validThumb("data:image/jpeg;base64,/9j/4AAQSkZJRg==")).toBe(true);
    expect(validThumb("data:text/html;base64,PHNjcmlwdD4=")).toBe(false);
    expect(validThumb("https://example.com/a.jpg")).toBe(false);
    expect(validThumb(`data:image/jpeg;base64,${"A".repeat(2_000_000)}`)).toBe(false);
    expect(validThumb(null)).toBe(false);
  });
});

describe("choosing which model to ask", () => {
  const m = (modelId: string, providerId: string, strong = false, priority = 100) => ({ modelId, providerId, strong, priority });
  const models = [
    m("google/gemma-3-12b-it", "nvidia"),
    m("meta/llama-3.2-11b-vision-instruct", "nvidia"),
    m("meta-llama/llama-4-scout-17b-16e-instruct", "groq"),
    m("qwen/qwen2.5-vl-72b-instruct:free", "openrouter", true),
    m("llama-3.3-70b-versatile", "groq", true),
  ];
  it("leaves out models that cannot see, and tries the ones that say they can first", () => {
    const order = orderCandidates(models).map((c) => c.modelId);
    expect(order).not.toContain("llama-3.3-70b-versatile");
    expect(order).toHaveLength(4);
    expect(visionRank(order[0])).toBe(0);
    // The model whose family only usually sees is asked last.
    expect(order.at(-1)).toBe("google/gemma-3-12b-it");
  });
  it("takes providers in turn, so one provider being down does not use up the attempts", () => {
    const many = [m("a-vision-1", "nvidia"), m("a-vision-2", "nvidia"), m("a-vision-3", "nvidia"), m("b-vision-1", "groq")];
    const order = orderCandidates(many).map((c) => c.providerId);
    expect(order.slice(0, 2).sort()).toEqual(["groq", "nvidia"]);
  });
  it("starts with the model that worked last time and skips ones that cannot work", () => {
    const order = orderCandidates(models, { prefer: "google/gemma-3-12b-it", skip: ["meta/llama-3.2-11b-vision-instruct"] }).map((c) => c.modelId);
    expect(order[0]).toBe("google/gemma-3-12b-it");
    expect(order).not.toContain("meta/llama-3.2-11b-vision-instruct");
    expect(orderCandidates(models, { skip: models.map((x) => x.modelId) })).toEqual([]);
  });
  it("tells a model that will never work here from one that is only busy", () => {
    expect(isPermanentFailure("HTTP 404: {\"title\":\"Not Found\",\"detail\":\"Function 'x': Not found for account\"}")).toBe(true);
    expect(isPermanentFailure("HTTP 400: this model does not support image input")).toBe(true);
    expect(isPermanentFailure("HTTP 429: rate limit exceeded")).toBe(false);
    expect(isPermanentFailure("Request timed out")).toBe(false);
    expect(isPermanentFailure("HTTP 503: overloaded")).toBe(false);
  });
});

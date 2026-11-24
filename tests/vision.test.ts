import { describe, expect, it } from "vitest";
import { cleanTags, filenameTags, isVisionModel, looksLikeFilename, parseVisionReply, validThumb, visionPrompt } from "@/lib/ai/vision-core";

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

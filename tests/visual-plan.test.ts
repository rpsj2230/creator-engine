import { describe, expect, it } from "vitest";
import { boardIsFaithful, isTechnical, parseVisualPlan, placeMedia, planKey, visualPrompt } from "@/lib/media/visual-plan";
import { assTime, boardEvents } from "@/lib/media/boards";
import { parsePexelsVideos, pickStockVideo } from "@/lib/media/stock";

const scenes = ["Nine in ten first drafts need a human edit.", "A vector database stores meaning as numbers.", "I take the MRT to work every morning."];

describe("planning each scene's visual", () => {
  it("asks for boards in technical posts and footage in everyday ones, with no invented facts", () => {
    expect(visualPrompt({ title: "What is RAG", pillar: "AI agents", technical: true, scenes })).toContain("boards for most scenes");
    expect(visualPrompt({ title: "My commute", pillar: "NRI life", technical: false, scenes })).toContain("footage for most scenes");
    expect(visualPrompt({ title: "x", pillar: "y", technical: true, scenes })).toContain("Never add a number");
    expect(isTechnical("AI agents", "")).toBe(true);
    expect(isTechnical("NRI life", "Renting a room in Singapore")).toBe(false);
  });

  it("keeps good answers, drops boards with numbers the scene does not say, and fills gaps with footage", () => {
    const reply = JSON.stringify({
      scenes: [
        { kind: "board", board: { type: "stat", value: "73%", label: "of drafts" } },
        { kind: "board", board: { type: "term", term: "Vector database", meaning: "stores meaning as numbers" } },
        { kind: "footage", query: "Singapore MRT train morning" },
      ],
    });
    const plan = parseVisualPlan(`Here you go: ${reply}`, scenes, (i) => `fallback ${i}`);
    expect(plan[0]).toEqual({ kind: "footage", query: "fallback 0" });
    expect(plan[1]).toEqual({ kind: "board", board: { type: "term", term: "Vector database", meaning: "stores meaning as numbers" } });
    expect(plan[2]).toEqual({ kind: "footage", query: "singapore mrt train morning" });
    expect(parseVisualPlan("not json", scenes, () => "q").every((v) => v.kind === "footage")).toBe(true);
    expect(parseVisualPlan(JSON.stringify({ scenes: [{ kind: "footage", query: "technology" }] }), [scenes[0]], () => "laptop desk")[0]).toEqual({ kind: "footage", query: "laptop desk" });
  });

  it("checks a board's numbers against the narration", () => {
    expect(boardIsFaithful({ type: "math", expression: "1,000 tokens ≈ 750 words" }, "About 1,000 tokens make 750 words.")).toBe(true);
    expect(boardIsFaithful({ type: "stat", value: "40%", label: "faster" }, "It is much faster.")).toBe(false);
  });

  it("is made again only when the words change", () => {
    expect(planKey(scenes)).toBe(planKey([...scenes]));
    expect(planKey(scenes)).not.toBe(planKey([...scenes.slice(0, 2), "Different words"]));
  });

  it("uses each of the owner's media once, on footage scenes first", () => {
    const plan = [{ kind: "board" as const, board: { type: "flow" as const, items: ["A", "B"] } }, { kind: "footage" as const, query: "a" }, { kind: "footage" as const, query: "b" }, null];
    expect(placeMedia(plan, 1)).toEqual([null, 0, null, null]);
    expect(placeMedia(plan, 3)).toEqual([null, 0, 1, 2]);
    expect(placeMedia(plan, 0)).toEqual([null, null, null, null]);
  });
});

describe("explainer boards", () => {
  const frame = { width: 1080, height: 1920 };
  const theme = { accent: "#38bdf8", text: "#ffffff", font: "Inter" };
  it("appear within their scene, part by part, above the captions", () => {
    const events = boardEvents({ type: "steps", title: "How RAG answers", items: ["Search", "Pick", "Answer"] }, { start: 10, end: 16, frame, theme });
    expect(events.length).toBeGreaterThan(6);
    for (const e of events) expect(e).toMatch(/^Dialogue: \d,0:00:1\d\.\d\d,0:00:16\.00,Cap,/);
    const starts = events.filter((e) => e.includes("\\an4")).map((e) => e.split(",")[1]);
    expect(new Set(starts).size).toBe(3);
    const ys = events.flatMap((e) => [...e.matchAll(/\\pos\(\d+,(\d+)\)/g)].map((m) => Number(m[1]))).filter((y) => y > 0);
    for (const y of ys) expect(y).toBeLessThan(1920 * 0.6);
  });
  it("draw every type without throwing", () => {
    for (const board of [
      { type: "stat" as const, value: "90%", label: "of drafts" },
      { type: "term" as const, term: "RAG", meaning: "answers from your own notes" },
      { type: "flow" as const, items: ["Ask", "Search", "Answer"] },
      { type: "compare" as const, left: { title: "Chat", points: ["Replies"] }, right: { title: "Agent", points: ["Acts"] } },
      { type: "math" as const, expression: "2 + 2 = 4" },
    ]) expect(boardEvents(board, { start: 0, end: 4, frame, theme }).length).toBeGreaterThan(1);
    expect(assTime(65.5)).toBe("0:01:05.50");
  });
});

describe("stock video clips", () => {
  it("pick a sharp vertical file, never one already used", () => {
    const videos = parsePexelsVideos({
      videos: [
        { id: 1, duration: 12, user: { name: "Ana" }, video_files: [{ link: "https://videos.pexels.com/video-files/1/a-uhd.mp4", width: 2160, height: 3840, file_type: "video/mp4" }, { link: "https://videos.pexels.com/video-files/1/a-hd.mp4", width: 1080, height: 1920, file_type: "video/mp4" }, { link: "https://videos.pexels.com/video-files/1/a-sd.mp4", width: 540, height: 960, file_type: "video/mp4" }] },
        { id: 2, duration: 4, user: { name: "Ben" }, video_files: [{ link: "https://example.com/b.mp4", width: 720, height: 1280, file_type: "video/mp4" }] },
        { id: 3, duration: 3, video_files: [{ link: "https://videos.pexels.com/video-files/3/c.mp4", width: 1920, height: 1080, file_type: "video/mp4" }] },
      ],
    });
    expect(videos).toHaveLength(1);
    expect(videos[0]).toMatchObject({ id: "pexels-video:1", url: "https://videos.pexels.com/video-files/1/a-hd.mp4", credit: "Video by Ana on Pexels" });
    expect(pickStockVideo(videos, new Set(), 5)?.id).toBe("pexels-video:1");
    expect(pickStockVideo(videos, new Set(["pexels-video:1"]), 5)).toBeNull();
  });
});

describe("more stock video libraries", () => {
  it("reads Pixabay clips, choosing a sharp file that is not too heavy, vertical first", async () => {
    const { parsePixabayVideos } = await import("@/lib/media/stock");
    const videos = parsePixabayVideos({
      hits: [
        { id: 7, duration: 10, user: "Mia", videos: { large: { url: "https://cdn.pixabay.com/video/7/large.mp4", width: 3840, height: 2160, size: 150_000_000 }, medium: { url: "https://cdn.pixabay.com/video/7/medium.mp4", width: 1920, height: 1080, size: 20_000_000 }, small: { url: "https://cdn.pixabay.com/video/7/small.mp4", width: 1280, height: 720, size: 8_000_000 } } },
        { id: 8, duration: 6, user: "Raj", videos: { large: { url: "", width: 0, height: 0, size: 0 }, medium: { url: "https://cdn.pixabay.com/video/8/medium.mp4", width: 1080, height: 1920, size: 15_000_000 } } },
        { id: 9, duration: 6, videos: { medium: { url: "https://evil.example.com/x.mp4", width: 1920, height: 1080, size: 1 } } },
      ],
    });
    expect(videos.map((v) => v.id)).toEqual(["pixabay-video:8", "pixabay-video:7"]);
    expect(videos[1].url).toBe("https://cdn.pixabay.com/video/7/medium.mp4");
    expect(videos[1].credit).toBe("Video by Mia on Pixabay");
  });

  it("reads Coverr clips and keeps only Coverr's own addresses", async () => {
    const { parseCoverrVideos } = await import("@/lib/media/stock");
    const videos = parseCoverrVideos({ hits: [{ id: "a", duration: 9, is_vertical: true, max_width: 1080, max_height: 1920, urls: { mp4: "https://storage.coverr.co/videos/a?token=x" } }, { id: "b", urls: { mp4: "https://other.example.com/b.mp4" } }] });
    expect(videos).toHaveLength(1);
    expect(videos[0]).toMatchObject({ id: "coverr-video:a", source: "coverr", height: 1920 });
  });
});

describe("the owner's note on a remade video", () => {
  it("is given to the scene planner, inside the visual rules", async () => {
    const { visualPrompt } = await import("@/lib/media/visual-plan");
    const prompt = visualPrompt({ title: "T", pillar: "AI", technical: true, scenes: ["One.", "Two."], rules: "STRICT VISUAL RULES: x", note: "More real footage,\n fewer boards" });
    expect(prompt).toContain("asks for this change in the visuals");
    expect(prompt).toContain("More real footage, fewer boards");
    expect(prompt.indexOf("STRICT VISUAL RULES")).toBeLessThan(prompt.indexOf("asks for this change"));
    expect(visualPrompt({ title: "T", pillar: "AI", technical: true, scenes: ["One."] })).not.toContain("asks for this change");
  });
});

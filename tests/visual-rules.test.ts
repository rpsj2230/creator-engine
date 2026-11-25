import { describe, expect, it } from "vitest";
import { allowedVisuals, blockedTerm, NEUTRAL_PICTURE, safePicturePrompt, safeQuery, visualRulesText, visualTerms } from "@/lib/media/visual-rules";
import { parseIdentity } from "@/lib/brand-kit/identity";
import { parsePexelsVideos, parsePixabayVideos } from "@/lib/media/stock";

const TERMS = visualTerms("mosque, hijab\nbible study; prayer mat");

describe("the Brand Kit's strict visual rules", () => {
  it("keeps the blocked words as a clean list", () => {
    expect(TERMS).toEqual(["mosque", "hijab", "bible study", "prayer mat"]);
    expect(visualTerms(["Mosque", "mosque", " ", "x"])).toEqual(["mosque"]);
  });

  it("finds a blocked word or phrase, with plurals, in any description", () => {
    expect(blockedTerm("https://www.pexels.com/video/woman-in-hijab-using-laptop-123/", TERMS)).toBe("hijab");
    expect(blockedTerm("city, mosques, sunset", TERMS)).toBe("mosque");
    expect(blockedTerm("group bible study at home", TERMS)).toBe("bible study");
    expect(blockedTerm("office laptop people", TERMS)).toBeNull();
    // Whole words only: no match inside another word.
    expect(blockedTerm("hijabless", TERMS)).toBeNull();
    expect(blockedTerm("anything", [])).toBeNull();
  });

  it("leaves out stock results described with a blocked word", () => {
    const clips = [{ id: "a", about: "mosque, travel, city" }, { id: "b", about: "office, laptop" }, { id: "c" }];
    expect(allowedVisuals(clips, TERMS).map((c) => c.id)).toEqual(["b", "c"]);
    expect(allowedVisuals(clips, []).length).toBe(3);
  });

  it("replaces a search or picture prompt that touches a blocked word", () => {
    expect(safeQuery("people near mosque", TERMS, 0)).toBe("modern office laptop");
    expect(safeQuery("singapore mrt train", TERMS, 0)).toBe("singapore mrt train");
    const prompt = safePicturePrompt("A family at the mosque for Eid", TERMS);
    expect(prompt).not.toMatch(/mosque/i);
    expect(prompt).toContain(NEUTRAL_PICTURE);
    expect(safePicturePrompt("A desk", [])).toBe("A desk");
  });

  it("gives agents the owner's rules and the blocked words", () => {
    const text = visualRulesText("Never show X. Use neutral visuals.", TERMS);
    expect(text).toContain("STRICT VISUAL RULES");
    expect(text).toContain("Never show X.");
    expect(text).toContain("mosque, hijab, bible study, prayer mat");
    expect(visualRulesText("", [])).toBe("");
  });

  it("is kept in the Brand Kit identity", () => {
    const id = parseIdentity({ visualRules: "Line one\nLine two", blockedVisuals: "mosque, hijab" });
    expect(id.visualRules).toBe("Line one\nLine two");
    expect(id.blockedVisuals).toEqual(["mosque", "hijab"]);
    expect(parseIdentity({}).blockedVisuals).toEqual([]);
  });

  it("reads what each library says a clip shows", () => {
    const pexels = parsePexelsVideos({ videos: [{ id: 1, duration: 8, url: "https://www.pexels.com/video/man-praying-in-a-mosque-1/", video_files: [{ link: "https://videos.pexels.com/v/1.mp4", width: 1080, height: 1920, file_type: "video/mp4" }] }] });
    expect(pexels[0].about).toContain("mosque");
    const pixabay = parsePixabayVideos({ hits: [{ id: 2, duration: 9, tags: "office, laptop, work", videos: { large: { url: "https://cdn.pixabay.com/v/2.mp4", width: 1920, height: 1080, size: 1000 } } }] });
    expect(pixabay[0].about).toContain("office, laptop");
  });
});

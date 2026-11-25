import { describe, expect, it } from "vitest";
import { cleanFacebookPage, cleanInstagram, cleanYouTube, collaboratorPlan, collaboratorsFor, collaboratorsFromForm, parseCollaborators, withLine, type Collaborator } from "@/lib/social/collaborators";

// A stand-in for the submitted form: one value, or several for ticked boxes.
const collaboratorsForm = (values: Map<string, string | string[]>) => ({
  get: (name: string) => {
    const v = values.get(name);
    return Array.isArray(v) ? v[0] : (v ?? null);
  },
  getAll: (name: string) => {
    const v = values.get(name);
    return Array.isArray(v) ? v : v === undefined ? [] : [v];
  },
});

const NRI = "11111111-1111-4111-8111-111111111111";
const SG = "22222222-2222-4222-8222-222222222222";
const AI = "33333333-3333-4333-8333-333333333333";

const base: Collaborator = { id: "c1", name: "Friend", scope: "pillars", pillarIds: [NRI, SG], instagram: "friend.sg", facebookPageId: "102345678901234", youtube: "@friendsg", linkedin: "Friend Name", enabled: true };

describe("reading what the owner typed", () => {
  it("accepts handles and links in the usual forms", () => {
    expect(cleanInstagram("@Friend.SG")).toBe("friend.sg");
    expect(cleanInstagram("https://www.instagram.com/friend_sg/?hl=en")).toBe("friend_sg");
    expect(cleanInstagram("not a name!")).toBe("");
    expect(cleanFacebookPage("102345678901234")).toBe("102345678901234");
    expect(cleanFacebookPage("https://www.facebook.com/profile.php?id=102345678901234")).toBe("102345678901234");
    expect(cleanFacebookPage("https://www.facebook.com/people/Friend/102345678901234/")).toBe("102345678901234");
    expect(cleanFacebookPage("facebook.com/friendpage")).toBe("");
    expect(cleanYouTube("https://www.youtube.com/@FriendSG/videos")).toBe("@FriendSG");
    expect(cleanYouTube("friendsg")).toBe("@friendsg");
  });

  it("reads the Settings form, skipping empty rows and explaining bad entries", () => {
    const values = new Map<string, string | string[]>([
      ["name_0", "Friend"],
      ["instagram_0", "@friend.sg"],
      ["facebook_0", "102345678901234"],
      ["youtube_0", "youtube.com/@friendsg"],
      ["scope_0", "pillars"],
      ["pillars_0", [NRI, SG]],
      ["enabled_0", "on"],
      ["name_1", ""],
      ["name_2", "Other"],
      ["facebook_2", "facebook.com/otherpage"],
      ["scope_2", "pillars"],
    ]);
    const form = collaboratorsForm(values);
    const { list, problems } = collaboratorsFromForm(form, 3);
    expect(list[0]).toEqual({ ...base, linkedin: "" });
    expect(list).toHaveLength(2);
    expect(problems.join(" ")).toContain("Page ID");
    expect(problems.join(" ")).toContain("tick the pillars");
  });

  it("round-trips through storage", () => {
    expect(parseCollaborators({ collaborators: [base] })).toEqual([base]);
    expect(parseCollaborators(null)).toEqual([]);
    expect(parseCollaborators({ collaborators: [{ name: "" }] })).toEqual([]);
  });
});

describe("which posts and channels", () => {
  it("joins only posts in the chosen pillars (or their sub-pillars)", () => {
    expect(collaboratorsFor([base], NRI)).toHaveLength(1);
    expect(collaboratorsFor([base], "44444444-4444-4444-8444-444444444444", SG)).toHaveLength(1);
    expect(collaboratorsFor([base], AI)).toHaveLength(0);
    expect(collaboratorsFor([base], null)).toHaveLength(0);
    expect(collaboratorsFor([{ ...base, scope: "all" }], AI)).toHaveLength(1);
    expect(collaboratorsFor([{ ...base, enabled: false }], NRI)).toHaveLength(0);
  });

  it("gives each channel what it can take", () => {
    const many = ["a1", "b2", "c3", "d4"].map((u, i) => ({ ...base, id: `c${i}`, instagram: u, youtube: i === 0 ? "@one" : "", linkedin: i < 2 ? `Name ${i}` : "", facebookPageId: i === 0 ? "102345678901234" : "" }));
    const plan = collaboratorPlan(many);
    expect(plan.instagram).toEqual(["a1", "b2", "c3"]);
    expect(plan.instagramLeftOut).toEqual(["d4"]);
    expect(plan.facebookPages).toEqual(["102345678901234"]);
    expect(plan.youtubeLine).toBe("With @one");
    expect(plan.linkedinLine).toBe("With Name 0 and Name 1");
    expect(plan.instagramMention).toBe("With @a1, @b2, @c3 and @d4");
    expect(collaboratorPlan([])).toEqual({ instagram: [], instagramLeftOut: [], instagramMention: "", facebookPages: [], youtubeLine: "", linkedinLine: "" });
  });

  it("adds the mention line once", () => {
    expect(withLine("Caption", "With @one")).toBe("Caption\n\nWith @one");
    expect(withLine("Caption\n\nWith @one", "With @one")).toBe("Caption\n\nWith @one");
    expect(withLine("Caption", "")).toBe("Caption");
  });
});

describe("sharing to the Instagram Story", () => {
  it("is on unless switched off in Settings", async () => {
    const { parseInstagramStory } = await import("@/lib/content/default-channels");
    expect(parseInstagramStory(null)).toBe(true);
    expect(parseInstagramStory({ instagramStory: true })).toBe(true);
    expect(parseInstagramStory({ instagramStory: false })).toBe(false);
  });
});

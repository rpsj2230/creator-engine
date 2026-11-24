import { describe, expect, it } from "vitest";
import { distinctTopics, EMPTY_PROFILES, fitKeywords, fitProfiles, fitTo, hashtagWords, length, parseProfileReply, parseProfiles, PROFILE_FIELDS, profilePrompt, profilesEmpty, settleProfiles, spaceParagraphs, templateProfiles, unfoundedIn, type ProfileFacts } from "@/lib/brand-kit/profiles";

const facts: ProfileFacts = {
  name: "The NRI Techie",
  tagline: "Bridging Innovation Across Borders",
  mission: "Practical AI and automation for Indians building a life and a career abroad",
  audience: "Indian professionals living abroad who want to work smarter",
  topics: ["AI, agents and automation", "NRI life and Singapore", "Singapore lifestyle"],
  handle: "@thenritechie",
  hashtags: ["NRITechie", "AIAutomation"],
  links: [{ label: "Instagram", url: "https://instagram.com/thenritechie" }, { label: "Website", url: "https://example.com" }],
  contactEmail: "hello@example.com",
  signOff: "",
  copyright: "© The NRI Techie",
  disclaimer: "",
  cadence: "New videos every week",
};

describe("the profile fields", () => {
  it("cover every channel, each with a limit and a place to paste it", () => {
    expect(new Set(PROFILE_FIELDS.map((f) => f.channel))).toEqual(new Set(["YouTube", "Instagram", "Facebook", "X (Twitter)", "LinkedIn", "Anywhere else"]));
    expect(new Set(PROFILE_FIELDS.map((f) => f.key)).size).toBe(PROFILE_FIELDS.length);
    for (const field of PROFILE_FIELDS) {
      expect(field.limit, field.key).toBeGreaterThanOrEqual(80);
      expect(field.where.length, field.key).toBeGreaterThan(15);
    }
    const limit = (key: string) => PROFILE_FIELDS.find((f) => f.key === key)!.limit;
    expect(limit("youtube_description")).toBe(1000);
    expect(limit("instagram_bio")).toBe(150);
    expect(limit("x_bio")).toBe(160);
    expect(limit("facebook_bio")).toBe(101);
  });
});

describe("texts assembled from the Brand Kit", () => {
  const texts = templateProfiles(facts);

  it("fill every field, within its limit", () => {
    for (const field of PROFILE_FIELDS) {
      expect(texts[field.key].trim().length, field.key).toBeGreaterThan(10);
      expect(length(texts[field.key]), field.key).toBeLessThanOrEqual(field.limit);
    }
    expect(profilesEmpty(texts)).toBe(false);
    expect(profilesEmpty(EMPTY_PROFILES)).toBe(true);
  });

  it("say only what the kit says", () => {
    expect(texts.youtube_description).toContain("Bridging Innovation Across Borders.");
    expect(texts.youtube_description).toContain("• AI, agents and automation");
    expect(texts.youtube_description).toContain("New videos every week.");
    expect(texts.youtube_description).toContain("Instagram: https://instagram.com/thenritechie");
    expect(texts.youtube_description).toContain("Business enquiries: hello@example.com");
    expect(texts.youtube_keywords.split(", ")[0]).toBe("The NRI Techie");
    expect(texts.instagram_bio.split("\n").length).toBeLessThanOrEqual(3);
    expect(texts.linkedin_headline).toContain("The NRI Techie");
    expect(texts.short_bio).toBe("Bridging Innovation Across Borders.");
  });

  it("leave out a topic that only repeats another, and read naturally", () => {
    expect(distinctTopics(["AI, agents and automation", "NRI life and Singapore", "Singapore lifestyle", "Singapore lifestyle and cost of living", "AI agents"])).toEqual(["AI, agents and automation", "NRI life and Singapore", "Singapore lifestyle"]);
    expect(distinctTopics(["Money", "money", "Career"])).toEqual(["Money", "Career"]);
    expect(hashtagWords("AIForEveryone")).toBe("AI For Everyone");
    expect(hashtagWords("#NRILife")).toBe("NRI Life");
    expect(hashtagWords("IndiansAbroad")).toBe("Indians Abroad");
    const natural = templateProfiles({ ...facts, audience: "Working professionals and students in India", topics: ["AI, agents and automation", "NRI life and Singapore", "Singapore lifestyle", "AI agents"] });
    expect(natural.youtube_description).toContain("For working professionals and students in India.");
    expect(natural.youtube_description).not.toContain("• AI agents");
    expect(natural.instagram_bio).toContain("AI, agents and automation · NRI life and Singapore · Singapore lifestyle");
    expect(natural.youtube_keywords).toContain("AI Automation");
    expect(natural.youtube_keywords).not.toContain("AIAutomation");
    // A name or an abbreviation keeps its capital after "For".
    expect(templateProfiles({ ...facts, audience: "Indians living abroad" }).youtube_description).toContain("For Indians living abroad.");
  });

  it("still make a complete set from a nearly empty kit", () => {
    const bare = templateProfiles({ ...facts, tagline: "", mission: "", audience: "", topics: [], handle: "", hashtags: [], links: [], contactEmail: "", copyright: "", cadence: "" });
    for (const field of PROFILE_FIELDS) expect(length(bare[field.key]), field.key).toBeLessThanOrEqual(field.limit);
    expect(bare.youtube_description).toContain("The NRI Techie");
    expect(bare.short_bio).toBe("The NRI Techie.");
  });
});

describe("fitting a text to a platform's limit", () => {
  it("leaves a short text alone and tidies spacing", () => {
    expect(fitTo("  Hello   there.\n\n\n\nBye. ", 100)).toBe("Hello there.\n\nBye.");
  });

  it("drops whole lines, then whole sentences, then whole words", () => {
    expect(fitTo("First line here.\nSecond line here.\nThird line here.", 36)).toBe("First line here.\nSecond line here.");
    expect(fitTo("One sentence. Two sentence. Three sentence.", 30)).toBe("One sentence. Two sentence.");
    const cut = fitTo("Practical automation for professionals building a career abroad and", 40);
    expect(length(cut)).toBeLessThanOrEqual(40);
    expect(cut.endsWith(".")).toBe(true);
    expect(cut).not.toMatch(/\s(and|for|a)\.$/);
  });

  it("counts an emoji as one character, as the platforms do", () => {
    expect(length("AI 🚀")).toBe(4);
  });

  it("shortens a list of keywords by dropping whole keywords", () => {
    expect(fitKeywords("one, two, three, four", 13)).toBe("one, two");
    expect(fitKeywords("a, a, b", 100)).toBe("a, b");
  });

  it("keeps stored texts within their limits", () => {
    const parsed = parseProfiles({ instagram_bio: "x ".repeat(200), unknown: "dropped", x_bio: 5 });
    expect(length(parsed.instagram_bio)).toBeLessThanOrEqual(150);
    expect(parsed.x_bio).toBe("");
    expect(Object.keys(parsed).sort()).toEqual(PROFILE_FIELDS.map((f) => f.key).sort());
    expect(fitProfiles(EMPTY_PROFILES)).toEqual(EMPTY_PROFILES);
  });
});

describe("a writer's draft of the texts", () => {
  const template = templateProfiles(facts);

  it("is asked with the brand's facts, the limits and a ban on invented claims", () => {
    const prompt = profilePrompt(facts, "Brand voice: clear, warm.");
    expect(prompt).toContain("Bridging Innovation Across Borders");
    expect(prompt).toContain('"instagram_bio": Instagram bio, at most 150 characters.');
    expect(prompt).toContain("no follower counts, awards, years of experience");
    expect(prompt).toContain("Brand voice: clear, warm.");
  });

  it("is read from the object asked for, even with words around it", () => {
    const reply = parseProfileReply('Here:\n{"x_bio": "AI and automation for Indians abroad.", "youtube_keywords": ["The NRI Techie", "AI"], "extra": "x"}');
    expect(reply).toEqual({ x_bio: "AI and automation for Indians abroad.", youtube_keywords: "The NRI Techie, AI" });
    expect(parseProfileReply("no json")).toBeNull();
    expect(parseProfileReply('{"other": "x"}')).toBeNull();
  });

  it("keeps the fields that pass and fills the rest from the kit", () => {
    const settled = settleProfiles(
      {
        x_bio: "AI, automation and life in Singapore for Indians abroad. Practical, tested, no hype.",
        instagram_bio: "Trusted by 50,000 followers worldwide",
        facebook_bio: "10 years of experience in AI and automation",
        short_bio: "ok",
        linkedin_headline: "The NRI Techie | Practical AI and automation for Indians building a life abroad",
        facebook_about: "x".repeat(600),
      },
      template,
      facts,
    );
    expect(settled.texts.x_bio).toContain("no hype");
    expect(settled.texts.linkedin_headline).toContain("Practical AI");
    // Claims the brand never made, a text far too long and one too short all fall back.
    expect(settled.texts.instagram_bio).toBe(template.instagram_bio);
    expect(settled.texts.facebook_bio).toBe(template.facebook_bio);
    expect(settled.texts.facebook_about).toBe(template.facebook_about);
    expect(settled.texts.short_bio).toBe(template.short_bio);
    expect(settled.texts.youtube_description).toBe(template.youtube_description);
    expect(settled.fromWriter).toBe(2);
  });

  it("refuses the inventions seen in a real draft", () => {
    const bare: ProfileFacts = { ...facts, links: [], contactEmail: "", cadence: "" };
    const field = (key: string) => PROFILE_FIELDS.find((f) => f.key === key)!;
    // An email address made up from the handle.
    expect(unfoundedIn("Subscribe for clear guidance.\nContact: thenritechie@gmail.com", field("youtube_description"), bare)).toContain("thenritechie@gmail.com");
    // How often the brand posts, when that was never set.
    expect(unfoundedIn("New videos every week. Subscribe.", field("youtube_description"), bare)).toContain("every week");
    expect(unfoundedIn("Follow for weekly practical guides", field("instagram_bio"), bare)).toContain("weekly");
    // Accounts on platforms the kit does not list.
    expect(unfoundedIn("Also on Instagram, X, and Facebook @thenritechie", field("youtube_description"), bare)).toContain("Instagram");
    expect(unfoundedIn("Also on YouTube and X @thenritechie.", field("linkedin_about"), bare)).toContain("YouTube");
    expect(unfoundedIn("Honest notes. Find me on X.", field("instagram_bio"), bare)).toContain("on X");
    // A web address that was not given.
    expect(unfoundedIn("More at thenritechie.com", field("x_bio"), bare)).toContain("thenritechie.com");
    // The same things are fine once the Brand Kit supplies them.
    expect(unfoundedIn("New videos every week. Contact: hello@example.com. Also on Instagram: https://instagram.com/thenritechie", field("youtube_description"), facts)).toBe("");
    // A field may always name its own platform, and plain words are untouched.
    expect(unfoundedIn("Subscribe on YouTube for practical AI.", field("youtube_description"), bare)).toBe("");
    expect(unfoundedIn("AI and automation made practical. Honest notes on NRI life and Singapore. @thenritechie", field("x_bio"), bare)).toBe("");
    expect(unfoundedIn("Explained step by step, in plain words.", field("facebook_about"), bare)).toBe("");
  });

  it("tells a posting schedule from an everyday word", () => {
    const bare: ProfileFacts = { ...facts, links: [], contactEmail: "", cadence: "" };
    const about = PROFILE_FIELDS.find((f) => f.key === "linkedin_about")!;
    for (const fine of ["AI for your daily work, explained simply.", "Honest notes on daily life abroad.", "Tools I use every day at work.", "Small habits that make every day easier.", "10X your output with plain tools."]) expect(unfoundedIn(fine, about, bare), fine).toBe("");
    for (const schedule of ["AI tips daily.", "I post practical guides every day.", "Daily AI tips for busy people.", "New posts every Monday.", "A fresh guide each week.", "Guides twice a week.", "A monthly newsletter."]) expect(unfoundedIn(schedule, about, bare), schedule).not.toBe("");
    // Once a rhythm is given, the same rhythm in other words is fine, and a different one is not.
    const weekly: ProfileFacts = { ...bare, cadence: "New videos every week" };
    expect(unfoundedIn("Follow for weekly practical guides.", about, weekly)).toBe("");
    expect(unfoundedIn("AI tips daily.", about, weekly)).toContain("not the rhythm you gave");
  });

  it("sets a long text out as paragraphs, keeping a list under its heading", () => {
    const flat = "AI made practical for everyday work.\nFor working professionals and students.\nOn this channel:\n• AI tools\n• NRI life\nSubscribe for step-by-step tutorials.\nViews are my own.";
    expect(spaceParagraphs(flat)).toBe("AI made practical for everyday work.\n\nFor working professionals and students.\n\nOn this channel:\n• AI tools\n• NRI life\n\nSubscribe for step-by-step tutorials.\n\nViews are my own.");
    // A text that already has paragraphs, and a short one, are left as written.
    const spaced = "One.\n\nTwo:\n• a\n• b";
    expect(spaceParagraphs(spaced)).toBe(spaced);
    expect(spaceParagraphs("Line one\nLine two")).toBe("Line one\nLine two");
    // Only the long fields are laid out: an Instagram bio keeps its three short lines.
    const bare: ProfileFacts = { ...facts, links: [], contactEmail: "", cadence: "", disclaimer: "" };
    const settled = settleProfiles({ youtube_description: flat, instagram_bio: "Practical AI for work\nHonest notes on life abroad\nFor curious professionals" }, templateProfiles(bare), bare);
    expect(settled.texts.youtube_description).toBe(spaceParagraphs(flat));
    expect(settled.texts.instagram_bio).toBe("Practical AI for work\nHonest notes on life abroad\nFor curious professionals");
  });

  it("lets a bio describe its owner only in the brand's own words", () => {
    const bare: ProfileFacts = { ...facts, links: [], contactEmail: "", cadence: "" };
    const bio = PROFILE_FIELDS.find((f) => f.key === "x_bio")!;
    expect(unfoundedIn("AI made practical. Indian IT professional sharing what actually works.", bio, bare)).toContain("IT professional");
    expect(unfoundedIn("Software engineer in Singapore. AI made practical.", bio, bare)).toContain("Software engineer");
    expect(unfoundedIn("Founder and speaker. AI made practical.", bio, bare)).toContain("Founder");
    // Everyday wording that only looks like a title is left alone.
    expect(unfoundedIn("Simple steps to make it professional.", bio, bare)).toBe("");
    expect(unfoundedIn("For working professionals curious about AI.", bio, bare)).toBe("");
    // A title the brand itself uses may be repeated.
    expect(unfoundedIn("Notes from a software engineer abroad.", bio, { ...bare, mission: "A software engineer explains AI in plain words." })).toBe("");
  });

  it("says why a text was refused, and adds the brand's own note to the YouTube description", () => {
    const own: ProfileFacts = { ...facts, links: [], contactEmail: "", cadence: "", disclaimer: "Views are my own. Nothing here is financial advice." };
    const kit = templateProfiles(own);
    const settled = settleProfiles({ youtube_description: "Practical AI and honest notes on life abroad.\n\nSubscribe so you do not miss the next one.", instagram_bio: "Follow for weekly guides" }, kit, own);
    expect(settled.texts.youtube_description).toContain("Subscribe so you do not miss the next one.\n\nViews are my own.");
    expect(settled.texts.instagram_bio).toBe(kit.instagram_bio);
    expect(settled.refused).toEqual(["Instagram bio: it says “weekly”, and how often you post is not set"]);
    expect(settled.fromWriter).toBe(1);
  });

  it("allows a claim the brand itself makes", () => {
    const own = { ...facts, mission: "Fifteen years in tech, 12 years abroad: practical AI for Indians overseas" };
    const settled = settleProfiles({ x_bio: "12 years abroad. Practical AI for Indians overseas, tested first." }, templateProfiles(own), own);
    expect(settled.texts.x_bio).toContain("12 years abroad");
  });

  it("falls back completely when there is no draft", () => {
    expect(settleProfiles(null, template, facts)).toEqual({ texts: template, fromWriter: 0, refused: [] });
  });
});

import { describe, expect, it } from "vitest";
import { CORE_TAG, parseTagReply, retag, selectFacts, TAGGED_MARK, tagPrompt, topicsOf, topicsInTags } from "@/lib/knowledge/topics";

const fact = (id: string, title: string, body: string, tags: string[] = [], kind = "experience") => ({ id, kind, title, body, tags });

describe("topics", () => {
  it("finds a text's topics by its words", () => {
    expect(topicsOf("Finding a place to rent: a red flag with the deposit")).toEqual(["housing", "money"]);
    expect(topicsOf("Getting around Singapore: what my commute by MRT is really like")).toContain("commute");
    expect(topicsOf("Diwali away from family")).toEqual(expect.arrayContaining(["family", "festivals"]));
  });
  it("reads the AI's tags, keeping only known topics", () => {
    const reply = '{"facts": [{"n": 1, "topics": ["housing", "nonsense"], "core": false}, {"n": 2, "topics": ["move"], "core": true}]}';
    expect(parseTagReply(reply, 3)).toEqual([{ topics: ["housing"], core: false }, { topics: ["move"], core: true }, { topics: [], core: false }]);
    expect(tagPrompt([{ title: "Moved", body: "In 2019 from Pune" }])).toContain("1. Moved: In 2019 from Pune");
  });
  it("retags a fact: keeps its own tags, replaces topics, keeps a pinned core", () => {
    const tags = retag(["answered-for-a-post", "topic:food", CORE_TAG], { title: "Rent", body: "a room" }, { topics: ["housing"], core: false }, true);
    expect(tags).toEqual(["answered-for-a-post", "topic:housing", CORE_TAG, TAGGED_MARK]);
    // No AI answer: topics from its words, not marked as tagged (tried again later).
    expect(retag([], { title: "Rent deposit", body: "" }, null, false)).toEqual(["topic:housing", "topic:money"]);
    expect(topicsInTags(["topic:food", "core"])).toEqual(["food"]);
  });
});

describe("choosing facts for a post when there are many", () => {
  const facts = [
    fact("c1", "Where I came from", "I moved from Pune in 2019", ["topic:move", CORE_TAG]),
    fact("b1", "Never share", "No employer names", [], "boundary"),
    fact("h1", "Room rent", "My first room had a rushed deposit", ["topic:housing", "topic:money"]),
    fact("h2", "Listings", "Photos looked bigger than the room", ["topic:housing"]),
    fact("f1", "Lunch", "Hawker centre near the office", ["topic:food"]),
    fact("x1", "Unrelated", "Something about gardening", []),
  ];
  it("always gives the core profile and boundaries, then the matching facts first", () => {
    const chosen = selectFacts(facts, "Three things I wish I had checked before renting a room in Singapore").map((f) => f.id);
    expect(chosen.slice(0, 2)).toEqual(["c1", "b1"]);
    expect(chosen).toEqual(expect.arrayContaining(["h1", "h2"]));
    expect(chosen).not.toContain("f1");
    expect(chosen).not.toContain("x1");
  });
  it("keeps the selection the same size however many facts there are", () => {
    const many = Array.from({ length: 5000 }, (_, i) => fact(`r${i}`, `Rent note ${i}`, "room rent deposit", ["topic:housing"]));
    expect(selectFacts([...facts, ...many], "renting a room", { core: 40, relevant: 50 }).length).toBeLessThanOrEqual(2 + 50);
  });
});

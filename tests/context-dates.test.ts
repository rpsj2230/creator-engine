import { describe, expect, it } from "vitest";
import { knowledgeLine } from "@/lib/ai/context";

const now = new Date("2027-12-01T00:00:00Z");

describe("personal facts carry their date", () => {
  it("shows when a fact was recorded, and how to use one that can change", () => {
    expect(knowledgeLine({ kind: "experience", title: "Moved", body: "I moved in 2019", created_at: "2026-11-25T03:00:00Z" }, now)).toBe("- (experience) Moved: I moved in 2019 [recorded Nov 2026]");
    expect(knowledgeLine({ kind: "experience", title: "Lunch", body: "About S$5 to S$8", tags: ["time-sensitive"], created_at: "2027-03-10T00:00:00Z" }, now)).toBe(
      "- (experience) Lunch: About S$5 to S$8 [recorded Mar 2027; can change: give it as “as of” that month]",
    );
  });
  it("goes by the recorded date, not by when the app last tagged or indexed the fact", () => {
    // Recorded in Nov 2026, re-tagged by the app in Dec 2027: still a year old.
    expect(knowledgeLine({ kind: "experience", title: "Lunch", body: "About S$5", tags: ["time-sensitive", "recorded:2026-11-25"], created_at: "2026-11-25T00:00:00Z", updated_at: "2027-12-01T00:00:00Z" }, now)).toBeNull();
    // Edited by the owner in Mar 2027 (recorded tag): fresh, shown with that month.
    expect(knowledgeLine({ kind: "experience", title: "Lunch", body: "About S$6", tags: ["time-sensitive", "recorded:2027-03-02"], created_at: "2026-01-01T00:00:00Z" }, now)).toContain("recorded Mar 2027");
  });
  it("stops using a changing fact once it is a year old, but keeps past events", () => {
    expect(knowledgeLine({ kind: "experience", title: "Lunch", body: "About S$5", tags: ["time-sensitive"], created_at: "2026-11-25T00:00:00Z" }, now)).toBeNull();
    expect(knowledgeLine({ kind: "experience", title: "Moved", body: "In 2019", created_at: "2020-01-01T00:00:00Z" }, now)).not.toBeNull();
  });
});

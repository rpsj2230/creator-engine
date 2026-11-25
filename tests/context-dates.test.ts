import { describe, expect, it } from "vitest";
import { knowledgeLine } from "@/lib/ai/context";

const now = new Date("2027-12-01T00:00:00Z");

describe("personal facts carry their date", () => {
  it("shows when a fact was recorded, and how to use one that can change", () => {
    expect(knowledgeLine({ kind: "experience", title: "Moved", body: "I moved in 2019", updated_at: "2026-11-25T03:00:00Z" }, now)).toBe("- (experience) Moved: I moved in 2019 [recorded Nov 2026]");
    expect(knowledgeLine({ kind: "experience", title: "Lunch", body: "About S$5 to S$8", tags: ["time-sensitive"], updated_at: "2027-03-10T00:00:00Z" }, now)).toBe(
      "- (experience) Lunch: About S$5 to S$8 [recorded Mar 2027; can change: give it as “as of” that month]",
    );
  });
  it("stops using a changing fact once it is a year old, but keeps past events", () => {
    expect(knowledgeLine({ kind: "experience", title: "Lunch", body: "About S$5", tags: ["time-sensitive"], updated_at: "2026-11-25T00:00:00Z" }, now)).toBeNull();
    expect(knowledgeLine({ kind: "experience", title: "Moved", body: "In 2019", updated_at: "2020-01-01T00:00:00Z" }, now)).not.toBeNull();
  });
});

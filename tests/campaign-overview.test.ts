import { describe, expect, it } from "vitest";
import { campaignTiming, countStages, filterCampaigns, parseCampaignFilter, timingText } from "@/lib/campaigns/overview";

const c = (id: string, over: Partial<{ name: string; status: string; starts_on: string | null; ends_on: string | null; objective: string | null; brief: string | null; created_at: string }> = {}) => ({
  id,
  name: id,
  status: "planning",
  starts_on: null as string | null,
  ends_on: null as string | null,
  objective: null as string | null,
  brief: null as string | null,
  created_at: "2026-11-01T00:00:00Z",
  ...over,
});
const today = "2026-11-26";

describe("a campaign in time", () => {
  it("is running, upcoming or finished by its dates", () => {
    expect(campaignTiming(c("a", { starts_on: "2026-11-26", ends_on: "2026-11-30" }), today)).toBe("running");
    expect(campaignTiming(c("b", { starts_on: "2026-12-03", ends_on: "2026-12-22" }), today)).toBe("upcoming");
    expect(campaignTiming(c("c", { starts_on: "2026-11-01", ends_on: "2026-11-20" }), today)).toBe("finished");
    expect(campaignTiming(c("d"), today)).toBe("running");
    expect(campaignTiming(c("e", { status: "done", starts_on: "2026-12-01" }), today)).toBe("finished");
  });

  it("says when it starts or ends", () => {
    expect(timingText(c("a", { starts_on: "2026-11-26", ends_on: "2026-11-30" }), today)).toBe("Ends in 4 days");
    expect(timingText(c("a", { ends_on: "2026-11-26" }), today)).toBe("Ends today");
    expect(timingText(c("b", { starts_on: "2026-11-27" }), today)).toBe("Starts tomorrow");
    expect(timingText(c("b", { starts_on: "2026-12-03" }), today)).toBe("Starts in 7 days");
    expect(timingText(c("c", { ends_on: "2026-11-20" }), today)).toBe("Finished 20 Nov");
    expect(timingText(c("d"), today)).toBe("No end date");
  });
});

describe("a campaign's posts by point in the flow", () => {
  it("counts each point, and unwritten posts of a ChatGPT campaign need a script", () => {
    const stages = ["draft", "draft", "ready_for_approval", "building", "scheduled", "published", "published", "rejected"] as const;
    const app = countStages([...stages], false);
    expect(app.total).toBe(7);
    expect(app.published).toBe(2);
    expect(app.counts.find((x) => x.key === "writing")?.count).toBe(2);
    const chat = countStages([...stages], true);
    expect(chat.counts.find((x) => x.key === "needs_script")?.count).toBe(2);
    expect(chat.counts.find((x) => x.key === "writing")?.count).toBe(0);
  });
});

describe("search and filters", () => {
  const list = [
    c("Year-end NRI life", { starts_on: "2026-12-15", ends_on: "2026-12-31", objective: "family and distance" }),
    c("AI agents crash course", { starts_on: "2026-11-26", ends_on: "2026-12-01" }),
    c("Old series", { starts_on: "2026-10-01", ends_on: "2026-10-20" }),
    c("Singapore jobs", { starts_on: "2026-11-20", ends_on: "2026-11-30" }),
  ];
  it("reads the filters safely", () => {
    expect(parseCampaignFilter({ q: "  ai  agents ", show: "upcoming", writer: "chat", sort: "name" })).toEqual({ q: "ai agents", show: "upcoming", writer: "chat", sort: "name" });
    expect(parseCampaignFilter({ show: "bad", writer: "x", sort: "y" })).toEqual({ q: "", show: "all", writer: "any", sort: "start" });
  });
  it("sorts running first (soonest start), then upcoming, then finished (latest end)", () => {
    expect(filterCampaigns(list, parseCampaignFilter({}), today, () => false).map((x) => x.id)).toEqual(["Singapore jobs", "AI agents crash course", "Year-end NRI life", "Old series"]);
  });
  it("searches name, aim and brief by every word, and filters by time and writer", () => {
    expect(filterCampaigns(list, parseCampaignFilter({ q: "family" }), today, () => false).map((x) => x.id)).toEqual(["Year-end NRI life"]);
    expect(filterCampaigns(list, parseCampaignFilter({ show: "finished" }), today, () => false).map((x) => x.id)).toEqual(["Old series"]);
    expect(filterCampaigns(list, parseCampaignFilter({ writer: "chat" }), today, (id) => id === "Singapore jobs").map((x) => x.id)).toEqual(["Singapore jobs"]);
  });
});

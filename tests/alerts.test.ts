import { describe, expect, it } from "vitest";
import { ALERT_KEYS, badgeText, dueSoonTitle, isAlert } from "@/lib/alerts";

describe("alerts versus activity", () => {
  it("counts only what broke or needs the owner", () => {
    expect(isAlert({ type: "publish", severity: "warning", title: "Could not publish to YouTube" })).toBe(true);
    expect(isAlert({ type: "publish", severity: "warning", title: "Instagram needs to be connected again" })).toBe(true);
    expect(isAlert({ type: "publish", severity: "info", title: "The Facebook connection was removed" })).toBe(true);
    expect(isAlert({ type: "generation", severity: "warning", title: "A post could not be written" })).toBe(true);
    expect(isAlert({ type: "ai", severity: "critical", title: "AI work paused: brand context incomplete" })).toBe(true);
    expect(isAlert({ type: "video", severity: "warning", title: "Your footage could not be edited" })).toBe(true);
    expect(isAlert({ type: "alert", severity: "warning", title: "Due soon: 2 posts not approved yet (2 tomorrow)" })).toBe(true);
  });

  it("keeps routine updates as activity", () => {
    expect(isAlert({ type: "publish", severity: "info", title: "Published to YouTube" })).toBe(false);
    expect(isAlert({ type: "video", severity: "info", title: "Video ready" })).toBe(false);
    expect(isAlert({ type: "voice", severity: "info", title: "Voiceover ready to review" })).toBe(false);
    expect(isAlert({ type: "approval", severity: "info", title: "Ready for approval: Five phrases" })).toBe(false);
    expect(isAlert({ type: "ai", severity: "info", title: "Ready: campaign ideas" })).toBe(false);
    expect(isAlert({ type: "research", severity: "warning", title: "2 research sources could not be read" })).toBe(false);
    expect(isAlert({ type: "approval", severity: "warning", title: "Brand Constitution proposal is ready for review" })).toBe(false);
  });

  it("names the posts due soon with a fixed label, and caps the badge", () => {
    expect(dueSoonTitle(1, 2)).toBe("Due soon: 3 posts not approved yet (1 today, 2 tomorrow)");
    expect(dueSoonTitle(0, 1)).toBe("Due soon: 1 post not approved yet (1 tomorrow)");
    expect(dueSoonTitle(0, 1).startsWith(ALERT_KEYS.dueSoon)).toBe(true);
    expect(badgeText(7)).toBe("7");
    expect(badgeText(150)).toBe("99+");
  });
});

import { describe, expect, it } from "vitest";
import { pageInstagram, scopeFinding, testSummary } from "@/lib/social/connection-test-core";

describe("testing a connected account", () => {
  it("says which publishing permissions are missing", () => {
    expect(scopeFinding("facebook", ["pages_show_list", "pages_manage_posts", "pages_read_engagement", "business_management"]).ok).toBe(true);
    const missing = scopeFinding("instagram", ["instagram_basic", "pages_show_list"]);
    expect(missing.ok).toBe(false);
    expect(missing.text).toContain("Missing permission: instagram_content_publish");
    expect(scopeFinding("youtube", ["https://www.googleapis.com/auth/youtube.upload", "https://www.googleapis.com/auth/youtube.readonly"]).text).toContain("youtube.upload");
    // A service that does not list permissions is not counted as a failure.
    expect(scopeFinding("linkedin", null).ok).toBe(true);
  });

  it("sums up in one line", () => {
    expect(testSummary("Instagram (@thenritechie)", [{ ok: true, text: "Instagram answered for @thenritechie." }, { ok: true, text: "The publishing API answered: 0 of 100 posts used in the last 24 hours." }])).toEqual({
      ok: true,
      text: "Instagram (@thenritechie): connected and ready to publish. Instagram answered for @thenritechie. The publishing API answered: 0 of 100 posts used in the last 24 hours.",
    });
    expect(testSummary("Facebook Page", [{ ok: false, text: "x" }]).text).toContain("connected, but not ready.");
  });

  it("finds the Instagram account a Page is linked to", () => {
    expect(pageInstagram({ instagram_business_account: { id: "17841400000000001", username: "thenritechie" }, id: "1" })).toEqual({ id: "17841400000000001", username: "thenritechie" });
    expect(pageInstagram({ connected_instagram_account: { id: "17841400000000002" } })).toEqual({ id: "17841400000000002", username: null });
    expect(pageInstagram({ id: "123" })).toBeNull();
    expect(pageInstagram({ instagram_business_account: { id: "not-a-number" } })).toBeNull();
  });
});

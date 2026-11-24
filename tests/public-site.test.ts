import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { isPublicPath, PUBLIC_HOME } from "@/lib/public-paths";
import { cleanEmail, cleanName, cleanVerification, EMPTY_PUBLIC_SITE, operatorName, parsePublicSite, publicAppName, publicSiteGaps } from "@/lib/public-site-core";

const root = path.resolve(import.meta.dirname, "..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");

describe("what the public pages are told", () => {
  it("takes the Google code alone, or the whole line Search Console shows", () => {
    const code = "AbC123_def-456ghiJKL789mnoPQR012stuVWX345yz";
    expect(cleanVerification(code)).toBe(code);
    expect(cleanVerification(`<meta name="google-site-verification" content="${code}" />`)).toBe(code);
    expect(cleanVerification(`  <meta name='google-site-verification' content='${code}'>  `)).toBe(code);
    expect(cleanVerification("<script>alert(1)</script>")).toBe("");
    expect(cleanVerification("short")).toBe("");
    expect(cleanVerification(null)).toBe("");
  });

  it("accepts an email address and nothing else as the contact", () => {
    expect(cleanEmail(" Hello@Example.com ")).toBe("hello@example.com");
    expect(cleanEmail("not an email")).toBe("");
    expect(cleanEmail("a@b")).toBe("");
    expect(cleanEmail('x"><script>@example.com')).toBe("");
  });

  it("keeps names plain", () => {
    expect(cleanName("  The   NRI\tTechie ")).toBe("The NRI Techie");
    expect(cleanName("<b>Brand</b>")).toBe("b Brand /b");
    expect(cleanName("x".repeat(200)).length).toBe(80);
  });

  it("drops anything unexpected from what was stored", () => {
    expect(parsePublicSite(null)).toEqual(EMPTY_PUBLIC_SITE);
    expect(parsePublicSite({ appName: " My App ", contactEmail: "bad", googleVerification: "<x>", extra: 1 })).toEqual({ appName: "My App", operator: "", contactEmail: "", googleVerification: "" });
  });

  it("names the app after the brand until the owner chooses a name", () => {
    expect(publicAppName(EMPTY_PUBLIC_SITE, "The NRI Techie")).toBe("The NRI Techie Creator Engine");
    expect(publicAppName(EMPTY_PUBLIC_SITE, null)).toBe("Creator Engine");
    expect(publicAppName({ ...EMPTY_PUBLIC_SITE, appName: "Studio" }, "The NRI Techie")).toBe("Studio");
    expect(operatorName(EMPTY_PUBLIC_SITE, "The NRI Techie")).toBe("The NRI Techie");
    expect(operatorName({ ...EMPTY_PUBLIC_SITE, operator: "A Person" }, "Brand")).toBe("A Person");
  });

  it("says what Google's review still needs", () => {
    expect(publicSiteGaps(EMPTY_PUBLIC_SITE).length).toBe(2);
    expect(publicSiteGaps({ ...EMPTY_PUBLIC_SITE, contactEmail: "a@example.com", googleVerification: "AbC123_def-456ghiJKL" })).toEqual([]);
  });
});

describe("the pages anyone may read", () => {
  it("are let through the sign-in guard", () => {
    for (const page of ["/welcome", "/policy", "/privacy", "/terms", "/data-deletion", "/api/public/logo"]) expect(isPublicPath(page), page).toBe(true);
    expect(PUBLIC_HOME).toBe("/welcome");
  });

  it("do not open anything else", () => {
    for (const page of ["/", "/content", "/settings", "/api/media/123", "/policy-admin", "/welcomeback", "/api/publicity"]) expect(isPublicPath(page), page).toBe(false);
  });

  it("show the home page to a signed-out visitor at the app's own address", () => {
    const proxy = read("src/proxy.ts");
    expect(proxy).toContain('path === "/"');
    expect(proxy).toContain("NextResponse.rewrite");
  });

  it("carry what Google and YouTube require of a privacy policy", () => {
    const policy = read("src/app/(public)/policy/page.tsx");
    for (const needed of [
      "YouTube API Services",
      "http://www.google.com/policies/privacy",
      "https://www.youtube.com/t/terms",
      "https://security.google.com/settings/security/permissions",
      "https://developers.google.com/terms/api-services-user-data-policy",
      "Limited Use",
      "youtube.upload",
      "youtube.readonly",
      "youtube.force-ssl",
    ]) {
      expect(policy, needed).toContain(needed);
    }
  });

  it("name every Google permission the app really asks for, and no other", () => {
    const asked = [...read("src/lib/social/oauth.ts").matchAll(/googleapis\.com\/auth\/(youtube[a-z.-]*)/g)].map((m) => m[1]).sort();
    const policy = read("src/app/(public)/policy/page.tsx");
    const named = [...new Set([...policy.matchAll(/<code>(youtube[a-z.-]*)<\/code>/g)].map((m) => m[1]))].sort();
    expect(asked.length).toBeGreaterThan(0);
    expect(named).toEqual(asked);
  });

  it("bind users to the YouTube terms, and link the policy from the home page and the sign-in page", () => {
    expect(read("src/app/(public)/terms/page.tsx")).toContain("you agree to be bound by the");
    expect(read("src/app/(public)/welcome/page.tsx")).toContain('href="/policy"');
    expect(read("src/app/login/page.tsx")).toContain('href="/policy"');
  });
});

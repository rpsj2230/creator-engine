import { describe, expect, it } from "vitest";
import { atBoth, machineOrder, outsideSettings, peopleOrder, signInOrigin } from "@/lib/app-addresses";

const both = { main: "https://social.rupash.indevs.in", backup: "https://creator-engine-beta.vercel.app" };

describe("the app's two addresses", () => {
  it("machines try the backup first, people see the main one first", () => {
    expect(machineOrder(both)).toEqual(["https://creator-engine-beta.vercel.app", "https://social.rupash.indevs.in"]);
    expect(peopleOrder(both)).toEqual(["https://social.rupash.indevs.in", "https://creator-engine-beta.vercel.app"]);
    // An address from the environment joins after the backup, and nothing is listed twice.
    expect(machineOrder(both, ["https://social.rupash.indevs.in/"])).toEqual(["https://creator-engine-beta.vercel.app", "https://social.rupash.indevs.in"]);
    expect(machineOrder({ main: null, backup: null }, ["https://x.vercel.app"])).toEqual(["https://x.vercel.app"]);
  });

  it("writes a return address for both, for the setup steps", () => {
    expect(atBoth(both, "/api/social/meta/callback")).toBe("https://social.rupash.indevs.in/api/social/meta/callback and https://creator-engine-beta.vercel.app/api/social/meta/callback");
    expect(atBoth({ main: "https://a.example", backup: null }, "/x")).toBe("https://a.example/x");
    expect(atBoth({ main: null, backup: null }, "/x", "https://here.example")).toBe("https://here.example/x");
  });

  it("lists every outside setting, with both return addresses and the backup for machines", () => {
    const list = outsideSettings(both);
    const find = (where: string, what: string) => list.find((s) => s.where.startsWith(where) && s.what.startsWith(what))!;
    expect(find("Vercel", "Both").values).toEqual(["social.rupash.indevs.in", "creator-engine-beta.vercel.app"]);
    expect(find("Supabase → Authentication", "Site URL").values).toEqual(["https://social.rupash.indevs.in"]);
    expect(find("Supabase → Authentication", "Redirect URLs").values).toEqual(["https://social.rupash.indevs.in/**", "https://creator-engine-beta.vercel.app/**"]);
    expect(find("Google Cloud", "Authorised").values).toContain("https://creator-engine-beta.vercel.app/api/social/youtube/callback");
    expect(find("Meta app → Facebook Login", "Valid").values).toHaveLength(2);
    expect(find("Meta app → App settings", "App domains").values).toContain("https://social.rupash.indevs.in/data-deletion");
    expect(find("GitHub", "Secret APP_URL").values).toEqual(["https://creator-engine-beta.vercel.app"]);
    expect(find("Supabase → database timer", "The address").values).toEqual(["https://creator-engine-beta.vercel.app"]);
    // Nothing tells the owner to redirect one address to the other.
    expect(JSON.stringify(list)).not.toMatch(/redirect (the old|it) to/i);
  });
});

describe("where a sign-in with Facebook, Google and the rest starts", () => {
  const a = { main: "https://social.example.com", backup: "https://creator-engine-beta.vercel.app" };
  it("stays on either registered address", () => {
    expect(signInOrigin("https://social.example.com", a)).toBeNull();
    expect(signInOrigin("https://creator-engine-beta.vercel.app", a)).toBeNull();
    expect(signInOrigin("https://Creator-Engine-Beta.vercel.app/", a)).toBeNull();
  });
  it("moves from a Vercel preview address to the backup (it always answers), else the main one", () => {
    expect(signInOrigin("https://creator-engine-git-main-someone.vercel.app", a)).toBe("https://creator-engine-beta.vercel.app");
    expect(signInOrigin("https://creator-engine-abc123.vercel.app", { main: "https://social.example.com/", backup: null })).toBe("https://social.example.com");
  });
  it("stays when nothing is known, or on the developer's own computer", () => {
    expect(signInOrigin("https://creator-engine-git-main-someone.vercel.app", { main: null, backup: null })).toBeNull();
    expect(signInOrigin("http://localhost:3000", a)).toBeNull();
  });
});

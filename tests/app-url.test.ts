import { afterEach, describe, expect, it, vi } from "vitest";
import { appAnswersAt, normalizeAppUrl } from "@/lib/app-url";

afterEach(() => vi.unstubAllGlobals());

describe("normalizeAppUrl", () => {
  it("cleans an address down to its https origin", () => {
    expect(normalizeAppUrl("  https://App.Example.com/some/page?x=1  ")).toBe("https://app.example.com");
    expect(normalizeAppUrl("app.example.com/")).toBe("https://app.example.com");
  });
  it.each(["", "http://app.example.com", "https://localhost", "https://127.0.0.1", "https://intranet", "https://user:pw@app.example.com", "https://app.example.com:8443", "ftp://app.example.com"])(
    "refuses %s",
    (value) => {
      expect(() => normalizeAppUrl(value)).toThrow();
    },
  );
});

describe("appAnswersAt", () => {
  const stub = (status: number, body: unknown) => vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body), { status })));

  it("accepts an address where this app answers", async () => {
    stub(200, { ok: true, app: "creator-engine" });
    expect(await appAnswersAt("https://app.example.com")).toEqual({ ok: true });
  });
  it("refuses an address where a different site answers", async () => {
    stub(200, { hello: "world" });
    expect(await appAnswersAt("https://app.example.com")).toMatchObject({ ok: false, reason: expect.stringContaining("not this app") });
  });
  it("refuses an address that redirects or errors", async () => {
    stub(404, {});
    expect(await appAnswersAt("https://app.example.com")).toMatchObject({ ok: false });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 308, headers: { location: "https://other.example.com" } })));
    expect(await appAnswersAt("https://app.example.com")).toMatchObject({ ok: false, reason: expect.stringContaining("redirects") });
  });
  it("refuses an address where nothing answers", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("fetch failed"); }));
    expect(await appAnswersAt("https://app.example.com")).toMatchObject({ ok: false, reason: expect.stringContaining("Nothing answered") });
  });
});

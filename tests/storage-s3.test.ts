import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const creds = {
  endpoint: "https://s3.us-west-004.backblazeb2.com",
  region: "us-west-004",
  bucket: "creator-media",
  accessKeyId: "KEYID12345",
  secretAccessKey: "secret-secret-secret-1234",
};
const KEY = "2f1c9a3e-1111-4444-8888-abcdefabcdef/9b2d4c1e-2222-4333-8444-0123456789ab.mp4";

describe("presigned storage URLs", () => {
  it("creates an upload URL for the exact key, bucket and region, valid for two hours", async () => {
    const { presignUpload } = await import("@/lib/storage/s3");
    const url = new URL(await presignUpload(creds, KEY, "video/mp4"));
    expect(url.hostname).toBe("s3.us-west-004.backblazeb2.com");
    expect(url.pathname).toBe(`/creator-media/${KEY}`);
    expect(url.searchParams.get("X-Amz-Expires")).toBe("7200");
    expect(url.searchParams.get("X-Amz-Credential")).toContain("/us-west-004/s3/");
    expect(url.searchParams.get("X-Amz-Signature")).toMatch(/^[0-9a-f]{64}$/);
  });

  it("creates a read URL that stays the same for a 6-hour window and is valid at least an hour after it is given", async () => {
    const { presignRead } = await import("@/lib/storage/s3");
    const at = Date.UTC(2026, 10, 25, 7, 10);
    const a = await presignRead(creds, KEY, at);
    const b = await presignRead(creds, KEY, at + 4 * 3600_000);
    expect(a).toBe(b);
    const url = new URL(a);
    expect(url.searchParams.get("X-Amz-Date")).toBe("20261125T060000Z");
    expect(url.searchParams.get("X-Amz-Expires")).toBe(String(7 * 3600));
    // The browser may keep the file for a day.
    expect(url.searchParams.get("response-cache-control")).toBe("private, max-age=86400");
    // The next window gives a new link.
    expect(await presignRead(creds, KEY, at + 6 * 3600_000)).not.toBe(a);
  });
});

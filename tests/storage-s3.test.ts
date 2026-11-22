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

  it("creates a read URL valid for one hour", async () => {
    const { presignRead } = await import("@/lib/storage/s3");
    const url = new URL(await presignRead(creds, KEY));
    expect(url.searchParams.get("X-Amz-Expires")).toBe("3600");
  });
});

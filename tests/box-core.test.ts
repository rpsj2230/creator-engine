import { describe, expect, it } from "vitest";
import {
  basename,
  boxMetadataMatches,
  buildBoxAuthUrl,
  BOX_CHUNK_THRESHOLD,
  contentRange,
  digestHeader,
  isSafeBoxId,
  uploadModeFor,
} from "@/lib/storage/box-core";

describe("buildBoxAuthUrl", () => {
  const url = new URL(buildBoxAuthUrl({ clientId: "cid", redirectUri: "https://app.example.com/api/box/callback", state: "st-9" }));
  it("uses Box's authorization page with the state", () => {
    expect(url.origin).toBe("https://account.box.com");
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("state")).toBe("st-9");
    expect(url.searchParams.get("redirect_uri")).toBe("https://app.example.com/api/box/callback");
  });
});

describe("upload mode", () => {
  it("uses one request below the threshold and sessions from it", () => {
    expect(uploadModeFor(BOX_CHUNK_THRESHOLD - 1)).toBe("small");
    expect(uploadModeFor(BOX_CHUNK_THRESHOLD)).toBe("chunked");
  });
});

describe("header formats", () => {
  it("formats the digest header Box expects", () => expect(digestHeader("abc=")).toBe("sha=abc="));
  it("formats a byte range", () => expect(contentRange(0, 9, 100)).toBe("bytes 0-9/100"));
});

describe("ids and names", () => {
  it("accepts numeric ids, including the root", () => {
    expect(isSafeBoxId("0")).toBe(true);
    expect(isSafeBoxId("123456789")).toBe(true);
  });
  it("refuses anything else", () => {
    expect(isSafeBoxId("../etc")).toBe(false);
    expect(isSafeBoxId("12a")).toBe(false);
  });
  it("takes the file name from a storage key", () => expect(basename("brand/abc.mp4")).toBe("abc.mp4"));
});

describe("boxMetadataMatches", () => {
  const folder = "555";
  it("accepts a file with the expected name in the app folder", () =>
    expect(boxMetadataMatches({ id: "1", name: "abc.mp4", parent: { id: folder } }, folder, "abc.mp4")).toBe(true));
  it("refuses a file elsewhere, renamed or trashed", () => {
    expect(boxMetadataMatches({ id: "1", name: "abc.mp4", parent: { id: "9" } }, folder, "abc.mp4")).toBe(false);
    expect(boxMetadataMatches({ id: "1", name: "x.mp4", parent: { id: folder } }, folder, "abc.mp4")).toBe(false);
    expect(boxMetadataMatches({ id: "1", name: "abc.mp4", parent: { id: folder }, trashed: true }, folder, "abc.mp4")).toBe(false);
  });
});

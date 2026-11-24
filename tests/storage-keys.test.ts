import { describe, expect, it } from "vitest";
import { BUCKET_NAME_PATTERN, GB, MAX_DIRECT_UPLOAD_BYTES, MAX_SUPABASE_UPLOAD_BYTES, objectKey, safeExtension } from "@/lib/storage/keys";

const BRAND = "2f1c9a3e-1111-4444-8888-abcdefabcdef";
const UUID = "9b2d4c1e-2222-4333-8444-0123456789ab";

describe("safeExtension", () => {
  it("takes the extension from the file name, lower-cased", () => expect(safeExtension("Clip.MOV", "video/quicktime")).toBe("mov"));
  it("falls back to the MIME type", () => expect(safeExtension("noext", "image/png")).toBe("png"));
  it("never lets a path or dot through", () => expect(safeExtension("a.b/../c", "x/y")).not.toMatch(/[./]/));
  it("never returns an empty extension", () => expect(safeExtension("name.!!!", "")).toBe("bin"));
});

describe("objectKey", () => {
  it("places files under the brand folder", () => expect(objectKey(BRAND, "a.jpg", "image/jpeg", UUID)).toBe(`${BRAND}/${UUID}.jpg`));
  it("refuses a brand id that is not a UUID", () => expect(() => objectKey("../x", "a.jpg", "image/jpeg", UUID)).toThrow());
  it("refuses a malformed object id", () => expect(() => objectKey(BRAND, "a.jpg", "image/jpeg", "../../etc")).toThrow());
});

describe("bucket names", () => {
  it("accepts valid names", () => expect(BUCKET_NAME_PATTERN.test("creator-media-01")).toBe(true));
  it("accepts capitals (Backblaze names keep their case), and rejects slashes, dots and too-short names", () => {
    expect(BUCKET_NAME_PATTERN.test("NRI-Techie-Media")).toBe(true);
    expect(BUCKET_NAME_PATTERN.test("a/b")).toBe(false);
    expect(BUCKET_NAME_PATTERN.test("my.bucket")).toBe(false);
    expect(BUCKET_NAME_PATTERN.test("ab")).toBe(false);
    expect(BUCKET_NAME_PATTERN.test("abc")).toBe(true);
    expect(BUCKET_NAME_PATTERN.test("a")).toBe(false);
  });
});

describe("limits", () => {
  it("allows up to 5 GB per direct upload", () => expect(MAX_DIRECT_UPLOAD_BYTES).toBe(5 * GB));
  it("keeps the smaller limit for the fallback store", () => expect(MAX_SUPABASE_UPLOAD_BYTES).toBeLessThan(MAX_DIRECT_UPLOAD_BYTES));
});

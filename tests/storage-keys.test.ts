import { describe, expect, it } from "vitest";
import { MAX_DIRECT_UPLOAD_BYTES, objectKey, readS3Config, safeExtension, uploadLimitFor } from "@/lib/storage/keys";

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

describe("readS3Config", () => {
  it("returns null when nothing is configured, so Supabase Storage is used", () => expect(readS3Config({})).toBeNull());
  it("requires https", () =>
    expect(() =>
      readS3Config({ S3_ENDPOINT: "http://insecure.example", S3_BUCKET: "b", S3_ACCESS_KEY_ID: "a", S3_SECRET_ACCESS_KEY: "s" }),
    ).toThrow(/https/));
  it("defaults the region to auto", () =>
    expect(
      readS3Config({ S3_ENDPOINT: "https://s3.example.com/", S3_BUCKET: "b", S3_ACCESS_KEY_ID: "a", S3_SECRET_ACCESS_KEY: "s" })?.region,
    ).toBe("auto"));
});

describe("limits", () => {
  it("allows files up to 5 GB when stored on S3-compatible storage", () => expect(uploadLimitFor("s3")).toBe(MAX_DIRECT_UPLOAD_BYTES));
  it("keeps the smaller limit for Supabase Storage", () => expect(uploadLimitFor("supabase")).toBeLessThan(MAX_DIRECT_UPLOAD_BYTES));
});

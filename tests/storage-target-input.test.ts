import { describe, expect, it } from "vitest";
import { explainStorageError, normalizeTarget } from "@/lib/storage/target-input";

const b2 = { provider: "backblaze_b2" as const, endpoint: "s3.us-west-004.backblazeb2.com", region: "", accessKeyId: "0041a2b3c4d5e6f0000000001", secretAccessKey: "K004abcdefghijklmnopqrstuvwxyz1" };

describe("connecting Backblaze B2", () => {
  it("takes the endpoint as Backblaze shows it, and reads the region from it", () => {
    expect(normalizeTarget(b2)).toEqual({ ...b2, endpoint: "https://s3.us-west-004.backblazeb2.com", region: "us-west-004" });
    expect(normalizeTarget({ ...b2, endpoint: "https://s3.eu-central-003.backblazeb2.com/", region: "auto" }).region).toBe("eu-central-003");
  });

  it("removes spaces and line breaks picked up while copying", () => {
    expect(normalizeTarget({ ...b2, accessKeyId: " 0041a2b3c4d5e6f 0000000001\n", secretAccessKey: "K004abc defghijklmnopqrstuvwxyz1 " })).toMatchObject({ accessKeyId: "0041a2b3c4d5e6f0000000001", secretAccessKey: "K004abcdefghijklmnopqrstuvwxyz1" });
  });

  it("says plainly when the master key is used, the keys are swapped, or the endpoint is not Backblaze's", () => {
    // A 12-character key is tried, not refused in advance: Backblaze has the last word.
    expect(normalizeTarget({ ...b2, accessKeyId: "1a2b3c4d5e6f" }).accessKeyId).toBe("1a2b3c4d5e6f");
    expect(() => normalizeTarget({ ...b2, accessKeyId: "K004abcdefghijklmnopqrstuvwxyz1", secretAccessKey: "0041a2b3c4d5e6f0000000001" })).toThrow("swapped");
    expect(() => normalizeTarget({ ...b2, endpoint: "backblaze.com" })).toThrow("s3.us-west-004.backblazeb2.com");
    expect(() => normalizeTarget({ ...b2, endpoint: "http://s3.us-west-004.backblazeb2.com" })).toThrow("https");
  });

  it("uses region auto for Cloudflare R2", () => {
    expect(normalizeTarget({ ...b2, provider: "cloudflare_r2", endpoint: "abc123.r2.cloudflarestorage.com", region: "us-east-1" })).toMatchObject({ endpoint: "https://abc123.r2.cloudflarestorage.com", region: "auto" });
  });
});

describe("Backblaze's refusals in plain words", () => {
  it("explains each common one", () => {
    const malformed = explainStorageError("backblaze_b2", "Malformed Access Key Id", "1a2b3c4d5e6f");
    expect(malformed).toContain("The Access key ID you entered has 12 characters and starts with “1a”.");
    expect(malformed).toContain("refuses its Master Application Key and the account ID");
    expect(explainStorageError("backblaze_b2", "SignatureDoesNotMatch: The request signature we calculated does not match")).toContain("applicationKey");
    expect(explainStorageError("backblaze_b2", "The specified bucket does not exist (NoSuchBucket)")).toContain("bucket name");
    expect(explainStorageError("backblaze_b2", "AccessDenied: not entitled")).toContain("Read and Write");
    expect(explainStorageError("backblaze_b2", "getaddrinfo ENOTFOUND s3.us-west-04.backblazeb2.com")).toContain("could not be reached");
    expect(explainStorageError("backblaze_b2", "Something new")).toBe("Something new");
  });
});

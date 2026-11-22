import { describe, expect, it } from "vitest";
import { buildAuthUrl, DRIVE_SCOPE, isSafeDriveId, metadataMatches } from "@/lib/storage/drive-core";

describe("buildAuthUrl", () => {
  const url = new URL(buildAuthUrl({ clientId: "cid.apps", redirectUri: "https://app.example.com/api/google/callback", state: "st-123" }));
  it("requests only the drive.file scope", () => expect(url.searchParams.get("scope")).toBe(DRIVE_SCOPE));
  it("asks for a refresh token and the consent screen", () => {
    expect(url.searchParams.get("access_type")).toBe("offline");
    expect(url.searchParams.get("prompt")).toBe("consent");
  });
  it("carries the state and redirect address", () => {
    expect(url.searchParams.get("state")).toBe("st-123");
    expect(url.searchParams.get("redirect_uri")).toBe("https://app.example.com/api/google/callback");
    expect(url.origin).toBe("https://accounts.google.com");
  });
});

describe("isSafeDriveId", () => {
  it("accepts typical Drive ids", () => expect(isSafeDriveId("1AbCdEfGhIjKlMnOpQrS")).toBe(true));
  it("refuses path tricks and short values", () => {
    expect(isSafeDriveId("../../etc/passwd")).toBe(false);
    expect(isSafeDriveId("abc?x=1")).toBe(false);
    expect(isSafeDriveId("short")).toBe(false);
  });
});

describe("metadataMatches", () => {
  const folder = "FOLDER_ID_123456";
  it("accepts a file with the expected name in the app's folder", () =>
    expect(metadataMatches({ id: "x", name: "b/k.mp4", parents: [folder] }, folder, "b/k.mp4")).toBe(true));
  it("refuses a file elsewhere, renamed, or trashed", () => {
    expect(metadataMatches({ id: "x", name: "b/k.mp4", parents: ["other"] }, folder, "b/k.mp4")).toBe(false);
    expect(metadataMatches({ id: "x", name: "other.mp4", parents: [folder] }, folder, "b/k.mp4")).toBe(false);
    expect(metadataMatches({ id: "x", name: "b/k.mp4", parents: [folder], trashed: true }, folder, "b/k.mp4")).toBe(false);
  });
});

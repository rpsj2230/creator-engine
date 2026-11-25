import { describe, expect, it } from "vitest";
import { isStorageCapError, isStorageCapNote, STORAGE_CAP_NOTE, videoClaimable } from "@/lib/media/pictures";
import { ownerTodos } from "@/lib/owner-todos-core";

describe("the file storage's daily download cap", () => {
  it("recognises Backblaze's refusal as passed on by the app and the worker", () => {
    expect(isStorageCapError("Cannot download file, download bandwidth or transaction (Class B) cap exceeded.")).toBe(true);
    expect(isStorageCapError("asset 3109d169-7c61-4b8c-8a1c-0fb3196cb338: HTTP 503 storage download cap reached: AccessDenied")).toBe(true);
    expect(isStorageCapError("asset x: HTTP 404 Not found")).toBe(false);
    expect(isStorageCapError(undefined)).toBe(false);
  });

  it("holds a waiting video until midnight UTC, then offers it again", () => {
    expect(isStorageCapNote(STORAGE_CAP_NOTE)).toBe(true);
    const waitedAt = "2026-11-25T11:30:00Z";
    expect(videoClaimable(STORAGE_CAP_NOTE, waitedAt, new Date("2026-11-25T23:59:00Z"))).toBe(false);
    expect(videoClaimable(STORAGE_CAP_NOTE, waitedAt, new Date("2026-11-26T00:30:00Z"))).toBe(true);
  });

  it("asks the owner to raise the cap while videos wait", () => {
    const base = { stockVideoKey: true, aiPictures: true, aiPicturesUsedUp: false, backup: { at: null, known: false }, onlineVoice: false };
    expect(ownerTodos(base).some((t) => t.id === "storage-cap")).toBe(false);
    const todo = ownerTodos({ ...base, storageCapWaiting: 12 }).find((t) => t.id === "storage-cap");
    expect(todo?.state).toBe("todo");
    expect(todo?.why).toContain("12 videos are waiting");
    expect(todo?.steps.join(" ")).toContain("Caps & Alerts");
  });
});

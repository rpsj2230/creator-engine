import { describe, expect, it } from "vitest";
import {
  isPictureInfo,
  isPictureLimit,
  isPicturesNote,
  lastRenewal,
  MAX_PICTURE_WAITS,
  missingPicturesLine,
  NO_PICTURES_NOTE,
  pictureMode,
  PICTURES_NOTE,
  picturesCheck,
  picturesNote,
  picturesRenewed,
  picturesWaits,
  videoClaimable,
} from "@/lib/media/pictures";

describe("the free picture allowance", () => {
  it("knows a refusal that means no more today from one failed picture", () => {
    expect(isPictureLimit('image gen failed: HTTP 429 {"errors":[{"message":"AiError: you have used up your daily free allocation of 10,000 neurons"}]}')).toBe(true);
    expect(isPictureLimit("image gen failed: HTTP 429 Too Many Requests")).toBe(true);
    expect(isPictureLimit("image gen failed: HTTP 400 prompt was flagged")).toBe(false);
    expect(isPictureLimit("image gen: no image in response")).toBe(false);
    expect(isPictureLimit("fetch failed")).toBe(false);
  });

  it("marks a waiting post, and counts how often it has waited", () => {
    expect(picturesNote(1)).toBe(PICTURES_NOTE);
    expect(picturesNote(2)).toBe(`${PICTURES_NOTE} (day 2)`);
    expect(isPicturesNote(picturesNote(3))).toBe(true);
    expect(isPicturesNote("The worker is recording this voiceover")).toBe(false);
    expect(isPicturesNote(null)).toBe(false);
    expect(picturesWaits(picturesNote(1))).toBe(1);
    expect(picturesWaits(picturesNote(3))).toBe(3);
    expect(picturesWaits(null)).toBe(0);
    expect(picturesWaits(NO_PICTURES_NOTE)).toBe(0);
    expect(isPictureInfo(picturesNote(2))).toBe(true);
    expect(isPictureInfo(NO_PICTURES_NOTE)).toBe(true);
    expect(isPictureInfo("ffmpeg exited 1")).toBe(false);
  });

  it("waits for pictures by default, but not for ever, and never when told to skip", () => {
    expect(pictureMode(null)).toBe("wait");
    expect(pictureMode(picturesNote(1))).toBe("wait");
    expect(pictureMode(picturesNote(MAX_PICTURE_WAITS - 1))).toBe("wait");
    expect(pictureMode(picturesNote(MAX_PICTURE_WAITS))).toBe("optional");
    expect(pictureMode(NO_PICTURES_NOTE)).toBe("skip");
  });

  it("renews at midnight UTC, with a few minutes to spare", () => {
    expect(lastRenewal(new Date("2026-11-24T11:35:00Z")).toISOString()).toBe("2026-11-24T00:10:00.000Z");
    // Just after midnight the margin has not passed: the renewal that counts is yesterday's.
    expect(lastRenewal(new Date("2026-11-25T00:05:00Z")).toISOString()).toBe("2026-11-24T00:10:00.000Z");
    expect(lastRenewal(new Date("2026-11-25T00:10:00Z")).toISOString()).toBe("2026-11-25T00:10:00.000Z");
  });

  it("offers a waiting video again only after the allowance has renewed", () => {
    const since = "2026-11-24T10:25:00Z";
    expect(picturesRenewed(since, new Date("2026-11-24T10:35:00Z"))).toBe(false);
    expect(picturesRenewed(since, new Date("2026-11-24T23:59:00Z"))).toBe(false);
    expect(picturesRenewed(since, new Date("2026-11-25T00:05:00Z"))).toBe(false);
    expect(picturesRenewed(since, new Date("2026-11-25T00:11:00Z"))).toBe(true);
    // A post that went back to waiting after today's renewal waits for tomorrow's.
    expect(picturesRenewed("2026-11-25T00:20:00Z", new Date("2026-11-25T12:00:00Z"))).toBe(false);
    expect(picturesRenewed("2026-11-25T00:20:00Z", new Date("2026-11-26T00:10:00Z"))).toBe(true);
  });

  it("never holds back a video that is not waiting for pictures", () => {
    const now = new Date("2026-11-24T10:35:00Z");
    expect(videoClaimable(null, "2026-11-24T10:34:00Z", now)).toBe(true);
    expect(videoClaimable(NO_PICTURES_NOTE, "2026-11-24T10:34:00Z", now)).toBe(true);
    expect(videoClaimable(PICTURES_NOTE, "2026-11-24T10:34:00Z", now)).toBe(false);
    expect(videoClaimable(PICTURES_NOTE, "2026-11-23T10:34:00Z", now)).toBe(true);
  });
});

describe("saying when a video has scenes without a picture", () => {
  it("counts the scenes, and says nothing when all have one or nothing is known", () => {
    expect(missingPicturesLine(["ai", "none", "own", "none"])).toBe("2 of this video's 4 scenes have no picture: they show your brand's plain background.");
    expect(missingPicturesLine(["none", "none"])).toContain("None of this video's 2 scenes has a picture");
    expect(missingPicturesLine(["ai", "own"])).toBe("");
    expect(missingPicturesLine([undefined, undefined])).toBe("");
    expect(missingPicturesLine([])).toBe("");
  });
});

describe("the System check's line about pictures", () => {
  const withPictures = { id: "a", title: "Good one", pictures: ["ai", "ai", "own"] };
  const without = { id: "b", title: "Plain one", pictures: ["none", "ai", "none"] };
  const footage = { id: "c", title: "From footage", pictures: [undefined, undefined] };

  it("reports videos waiting for the allowance first, and asks nothing of the owner", () => {
    const check = picturesCheck({ waiting: [{ id: "w", title: "Waiting one" }], recent: [without] });
    expect(check.state).toBe("attention");
    expect(check.detail).toContain("1 video is waiting for pictures");
    expect(check.detail).toContain("Nothing is needed from you");
    expect(check.fix).toContain("Build it now without pictures");
    expect(check.href).toBe("/content/w");
    expect(picturesCheck({ waiting: [{ id: "w", title: "A" }, { id: "x", title: "B" }], recent: [] }).detail).toContain("2 videos are waiting");
  });

  it("flags the latest video when scenes of it have no picture", () => {
    const check = picturesCheck({ waiting: [], recent: [footage, without, withPictures] });
    expect(check.state).toBe("attention");
    expect(check.detail).toContain("“Plain one”, has no picture on 2 of its 3 scenes");
    expect(check.fix).toContain("Re-render video");
  });

  it("is content when the latest video has a picture on every scene", () => {
    const check = picturesCheck({ waiting: [], recent: [withPictures, without] });
    expect(check.state).toBe("ok");
    expect(check.detail).toContain("every one of its 3 scenes (0 stock video clips, 0 explainer boards, 2 AI pictures, 0 free stock photos, 1 of your own)");
  });

  it("has nothing to say before any video was built with this record", () => {
    expect(picturesCheck({ waiting: [], recent: [footage] }).state).toBe("off");
    expect(picturesCheck({ waiting: [], recent: [] }).state).toBe("off");
  });
});

describe("when the free photo libraries are only busy", () => {
  it("tries again within the hour, a few times, then waits for the allowance like any video", async () => {
    const { BUSY_RETRY_MS, MAX_BUSY_TRIES, PICTURES_BUSY_NOTE, busyTries, isWaitingForPictures, isPictureInfo, pictureMode, picturesNote, videoClaimable, waitNote } = await import("@/lib/media/pictures");
    const first = waitNote({ previous: null, busy: true, waited: 0 });
    expect(first).toBe(PICTURES_BUSY_NOTE);
    expect(waitNote({ previous: first, busy: true, waited: 0 })).toBe(`${PICTURES_BUSY_NOTE} (try 2)`);
    expect(busyTries(`${PICTURES_BUSY_NOTE} (try 4)`)).toBe(4);
    // After the last short try, the daily wait.
    expect(waitNote({ previous: `${PICTURES_BUSY_NOTE} (try ${MAX_BUSY_TRIES})`, busy: true, waited: 0 })).toBe(picturesNote(1));
    // Not busy: the daily wait, counted as before.
    expect(waitNote({ previous: null, busy: false, waited: 1 })).toBe(picturesNote(2));
    // It is a picture wait, information rather than an error, and a normal "wait" for the worker.
    expect(isWaitingForPictures(first)).toBe(true);
    expect(isPictureInfo(first)).toBe(true);
    expect(pictureMode(first)).toBe("wait");
    // Claimable again after the short wait, not before.
    const since = new Date("2026-11-24T15:31:00Z");
    expect(videoClaimable(first, since, new Date(since.getTime() + BUSY_RETRY_MS - 60_000))).toBe(false);
    expect(videoClaimable(first, since, new Date(since.getTime() + BUSY_RETRY_MS))).toBe(true);
  });
});

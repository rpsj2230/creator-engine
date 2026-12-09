import { describe, expect, it } from "vitest";
import { INBOX_MAX_BYTES, INBOX_MOVES_PER_RUN, isInboxFile, isInboxFolderName, presenterInboxPlan, SUPABASE_LINK_SECONDS, type InboxRecord } from "@/lib/storage/presenter-inbox-core";
import { UPKEEP_EVERY_MINUTES } from "@/lib/upkeep-core";

const BRAND = "00000000-0000-4000-8000-000000000001";
const path = (name: string, folder = "presenter") => `${BRAND}/${folder}/${name}`;
const file = (name: string, size: number | null = 1000, folder = "presenter") => ({ path: path(name, folder), size });
const rec = (name: string, over: Partial<InboxRecord> = {}): InboxRecord => ({ id: `id-${name}`, path: path(name), targetId: null, size: 1000, mime: "video/mp4", ...over });

describe("the presenter's drop folder", () => {
  it("knows the folder in any case, and only files directly inside it", () => {
    expect(isInboxFolderName("presenter")).toBe(true);
    expect(isInboxFolderName("Presenter")).toBe(true);
    expect(isInboxFolderName("presenters")).toBe(false);
    expect(isInboxFile(path("Navy shirt.mp4"))).toBe(true);
    expect(isInboxFile(path("Navy shirt.mp4", "Presenter"))).toBe(true);
    expect(isInboxFile(path(".emptyFolderPlaceholder"))).toBe(false);
    expect(isInboxFile(`${BRAND}/presenter/old/clip.mp4`)).toBe(false);
    expect(isInboxFile(`${BRAND}/clip.mp4`)).toBe(false);
  });

  it("moves files still in Supabase Storage, and removes originals only once their record points elsewhere", () => {
    const plan = presenterInboxPlan(
      [file("voice.m4a"), file("Navy shirt.mp4"), file("Grey tee.mp4")],
      [rec("voice.m4a", { mime: "audio/mp4" }), rec("Navy shirt.mp4", { targetId: "b2-main" }), rec("Grey tee.mp4")],
    );
    expect(plan.move.map((r) => r.id)).toEqual(["id-voice.m4a", "id-Grey tee.mp4"]);
    expect(plan.remove).toEqual([path("Navy shirt.mp4")]);
    expect(plan.unregistered).toEqual([]);
  });

  it("leaves files the SQL file has not added to the Media library", () => {
    const plan = presenterInboxPlan([file("new clip.mp4"), file(".emptyFolderPlaceholder")], []);
    expect(plan.unregistered).toEqual([path("new clip.mp4")]);
    expect(plan.move).toEqual([]);
    expect(plan.remove).toEqual([]);
  });

  it("moves a few files a run and leaves very large ones where they are", () => {
    const names = Array.from({ length: INBOX_MOVES_PER_RUN + 2 }, (_, i) => `clip ${i}.mp4`);
    const plan = presenterInboxPlan([...names.map((n) => file(n)), file("huge.mov", INBOX_MAX_BYTES + 1)], [...names.map((n) => rec(n)), rec("huge.mov")]);
    expect(plan.move).toHaveLength(INBOX_MOVES_PER_RUN);
    expect(plan.tooLarge).toEqual([path("huge.mov")]);
  });

  it("takes the size from the listing when the record has none", () => {
    const plan = presenterInboxPlan([file("clip.mp4", 5000)], [rec("clip.mp4", { size: null })]);
    expect(plan.move[0].size).toBe(5000);
  });

  it("runs far enough apart that every link handed out before a move has expired before the original is removed", () => {
    expect(UPKEEP_EVERY_MINUTES.inbox * 60).toBeGreaterThanOrEqual(2 * SUPABASE_LINK_SECONDS);
  });
});

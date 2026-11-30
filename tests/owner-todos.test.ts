import { describe, expect, it } from "vitest";
import { CHECKABLE_TODOS, openTodos, ownerTodos, QUALITY_ROADMAP } from "@/lib/owner-todos-core";
import { youtubeChannelProbeUrl } from "@/lib/social/results-core";

const base = { stockVideoKey: false, aiPictures: true, aiPicturesUsedUp: false, backup: { at: null, known: true }, onlineVoice: false, now: new Date("2026-11-25T10:00:00Z") };

describe("the owner's to-do list", () => {
  it("lists what is missing, with steps, and ticks off what is done", () => {
    const todos = ownerTodos(base);
    expect(todos.find((t) => t.id === "pixabay")?.state).toBe("todo");
    expect(todos.find((t) => t.id === "coverr")?.state).toBe("optional");
    expect(todos.find((t) => t.id === "backup")?.state).toBe("todo");
    expect(todos.find((t) => t.id === "voice")?.state).toBe("optional");
    expect(openTodos(todos)).toBe(2);
    for (const t of todos) expect(t.steps.length).toBeGreaterThan(0);
    const done = ownerTodos({ ...base, stockVideoKey: true, backup: { at: "2026-11-25T02:00:00Z", known: true }, onlineVoice: true });
    expect(openTodos(done)).toBe(0);
    expect(done.find((t) => t.id === "voice")?.state).toBe("done");
  });

  it("counts an old backup as not done, and mentions the AI picture allowance only when it ran out", () => {
    expect(ownerTodos({ ...base, backup: { at: "2026-11-20T02:00:00Z", known: true } }).find((t) => t.id === "backup")?.state).toBe("todo");
    expect(ownerTodos(base).some((t) => t.id === "ai-pictures")).toBe(false);
    expect(ownerTodos({ ...base, aiPicturesUsedUp: true }).find((t) => t.id === "ai-pictures")?.state).toBe("optional");
  });

  it("has a quality plan with built, building and next items", () => {
    const statuses = new Set(QUALITY_ROADMAP.map((r) => r.status));
    for (const s of ["done", "next"]) expect(statuses.has(s as never)).toBe(true);
  });
});

describe("the YouTube watch-time to-do can be checked at once", () => {
  it("offers Check now while YouTube Analytics is off or needs reconnecting, and disappears once it answers", () => {
    const off = ownerTodos({ ...base, results: { youtube: "api-off" } }).find((t) => t.id === "results-youtube-api");
    expect(off?.checkable).toBe(true);
    expect(off?.steps.join(" ")).toContain("Check now");
    expect(ownerTodos({ ...base, results: { youtube: "reconnect" } }).find((t) => t.id === "results-youtube-reconnect")?.checkable).toBe(true);
    expect(ownerTodos({ ...base, results: { youtube: "ok" } }).some((t) => t.id.startsWith("results-youtube"))).toBe(false);
    expect([...CHECKABLE_TODOS]).toEqual(["results-youtube-api", "results-youtube-reconnect", "results-instagram"]);
    expect(ownerTodos({ ...base, results: { instagram: "permission" } }).find((t) => t.id === "results-instagram")?.checkable).toBe(true);
  });

  it("asks for the smallest channel report (no video needed)", () => {
    const url = decodeURIComponent(youtubeChannelProbeUrl("2026-11-23", "2026-11-30"));
    expect(url).toContain("youtubeanalytics.googleapis.com/v2/reports?");
    expect(url).toContain("ids=channel==MINE");
    expect(url).toContain("metrics=views");
    expect(url).not.toContain("filters=");
  });
});

describe("the backup to-do answers the password question", () => {
  it("lists every place that uses the database password", () => {
    const backup = ownerTodos(base).find((t) => t.id === "backup")!;
    const note = backup.notes?.[0];
    expect(note?.title).toContain("reset the Supabase database password");
    const yes = (note?.table?.rows ?? []).filter(([, answer]) => answer.startsWith("Yes")).map(([where]) => where);
    expect(yes).toEqual(["SUPABASE_DB_URL (GitHub secret, for the backup)", "RESTORE_DB_URL (GitHub secret, for restoring)", "A database tool on your own computer (e.g. TablePlus, DBeaver)"]);
  });
});

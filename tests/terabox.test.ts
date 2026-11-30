import { describe, expect, it } from "vitest";
import {
  archiveHealth,
  archivePath,
  chunkRanges,
  classifyErrno,
  uploadHostCandidates,
  inArchiveNight,
  TERABOX_BUCKET,
  dueForArchive,
  extractJsToken,
  isArchiveProvider,
  isS3Provider,
  parseArchiveSettings,
  parseTeraboxCookie,
  teraboxSign,
  type ArchiveJob,
  type ArchivePost,
} from "@/lib/storage/terabox-core";

const NOW = Date.parse("2026-11-26T12:00:00Z");
const ago = (days: number) => new Date(NOW - days * 86_400_000).toISOString();

describe("teraboxSign", () => {
  it("matches the reference implementation", () => {
    // Values produced by the open-source TeraBox driver's own sign function.
    expect(teraboxSign("2d5e1f8c9a7b3c4d", "f1e2d3c4b5a69788")).toBe("po/1Hczmb4kPmbPegFfjLw==");
    expect(teraboxSign("abc", "hello terabox sign 0123456789")).toBe("pfi1RTf/mRZehg2lVgy9vfryxVyyLUMsOp+IGCI=");
  });
});

describe("parseTeraboxCookie", () => {
  it("keeps only ndus, however it was pasted", () => {
    const v = "Y2xxxxABCDEFGHIJKLMNOPQRSTUV_1234567890-abc";
    expect(parseTeraboxCookie(v)).toBe(`ndus=${v}`);
    expect(parseTeraboxCookie(`ndus=${v}`)).toBe(`ndus=${v}`);
    expect(parseTeraboxCookie(`Cookie: browserid=zz; lang=en; ndus=${v}; ndut_fmt=1`)).toBe(`ndus=${v}`);
    expect(parseTeraboxCookie("  ")).toBeNull();
    expect(parseTeraboxCookie("short")).toBeNull();
    expect(parseTeraboxCookie("lang=en; browserid=zz")).toBeNull();
  });
});

describe("extractJsToken", () => {
  it("reads the token from TeraBox's page", () => {
    const html = 'x<script>eval(decodeURIComponent(`function%20fn%28a%29%7Bwindow.jsToken%20%3D%20a%7D%3Bfn%28%22ABC123DEF%22%29`))</script>';
    expect(extractJsToken(html)).toBe("ABC123DEF");
    expect(extractJsToken('<script>function fn(a){window.jsToken = a};fn("XYZ789")</script>')).toBe("XYZ789");
    expect(extractJsToken("<html>signed out</html>")).toBeNull();
  });
});

describe("chunks and paths", () => {
  it("cuts files into 4 MB parts", () => {
    const mb = 1024 * 1024;
    expect(chunkRanges(10 * mb)).toEqual([
      { start: 0, end: 4 * mb },
      { start: 4 * mb, end: 8 * mb },
      { start: 8 * mb, end: 10 * mb },
    ]);
    expect(chunkRanges(100)).toEqual([{ start: 0, end: 100 }]);
  });

  it("files a video by the month, then the day, it was published, with a readable, unique name", () => {
    expect(archivePath({ id: "a1b2c3d4-0000", title: "Five things: your first week abroad!" }, "2026-11-25")).toBe("/Social Media archive/2026-11/2026-11-25/Five-things-your-first-week-abroad-a1b2c3d4.mp4");
    expect(archivePath({ id: "a1b2c3d4-0000", title: "x" }, "")).toBe("/Social Media archive/undated/undated/x-a1b2c3d4.mp4");
  });

  it("tells storage kinds apart", () => {
    expect(isS3Provider("backblaze_b2")).toBe(true);
    expect(isS3Provider("terabox")).toBe(false);
    expect(isS3Provider("google_drive")).toBe(false);
    expect(isArchiveProvider("terabox")).toBe(true);
  });
});

describe("failures and health", () => {
  it("classifies TeraBox answers", () => {
    expect(classifyErrno(-6, "x").kind).toBe("login");
    expect(classifyErrno(9000, "x").kind).toBe("region");
    expect(classifyErrno(-10, "x").kind).toBe("full");
    expect(classifyErrno(31023, "x").kind).toBe("changed");
  });

  it("shows a login problem at once, other problems after two in a row", () => {
    expect(archiveHealth([]).state).toBe("unknown");
    expect(archiveHealth([{ ok: false, kind: "login", at: ago(0) }, { ok: true, at: ago(1) }])).toMatchObject({ state: "broken", kind: "login" });
    expect(archiveHealth([{ ok: false, kind: "network", at: ago(0) }, { ok: true, at: ago(1) }]).state).toBe("ok");
    expect(archiveHealth([{ ok: false, kind: "changed", at: ago(0) }, { ok: false, kind: "network", at: ago(0.25) }, { ok: true, at: ago(1) }])).toMatchObject({ state: "broken", kind: "changed", since: ago(0.25), lastOk: ago(1) });
    expect(archiveHealth([{ ok: true, at: ago(0) }, { ok: false, kind: "login", at: ago(0.5) }]).state).toBe("ok");
  });

  it("accepts only the offered day choices", () => {
    expect(parseArchiveSettings({ afterDays: 30 })).toEqual({ afterDays: 30 });
    expect(parseArchiveSettings({ afterDays: Number("off") })).toEqual({ afterDays: null });
    expect(parseArchiveSettings(null)).toEqual({ afterDays: null });
  });
});

describe("dueForArchive", () => {
  const post = (id: string, video: string | null = `v-${id}`, status = "published"): ArchivePost => ({ id, title: id, status, video_asset_id: video });
  const job = (id: string, status: string, days: number): ArchiveJob => ({ content_id: id, status, published_at: status === "published" ? ago(days) : null, updated_at: ago(days) });
  const onS3 = new Set(["v-a", "v-b", "v-c", "v-d", "v-e"]);

  it("moves a video once every channel went out the chosen days ago", () => {
    const jobs = [job("a", "published", 40), job("a", "published", 35), job("b", "published", 40), job("b", "published", 3)];
    const due = dueForArchive([post("a"), post("b")], jobs, onS3, 30, NOW);
    expect(due.map((d) => d.post.id)).toEqual(["a"]);
    // Filed under the day it was first published; moved after the last channel.
    expect(due[0].firstOut).toBe(ago(40));
    expect(due[0].outAt).toBe(ago(35));
  });

  it("never moves a video while a channel failed or is still scheduled, or one already moved", () => {
    const jobs = [job("c", "published", 40), job("c", "failed", 40), job("d", "published", 40), job("d", "queued", 1), job("e", "published", 40)];
    const moved = new Set(["v-a", "v-b"]);
    expect(dueForArchive([post("c"), post("d"), post("e")], jobs, onS3, 30, NOW).map((d) => d.post.id)).toEqual(["e"]);
    expect(dueForArchive([post("e")], jobs, moved, 30, NOW)).toEqual([]);
  });

  it("skips posts not published and posts without a video", () => {
    const jobs = [job("a", "published", 40), job("b", "published", 40)];
    expect(dueForArchive([post("a", "v-a", "approved"), post("b", null)], jobs, onS3, 7, NOW)).toEqual([]);
  });
});

describe("TeraBox uploads", () => {
  it("tries the servers TeraBox names first, then the account's regional one, then the usual one", () => {
    expect(uploadHostCandidates(["c-sg.terabox.com", "C-JP.terabox.com"], "https://dm.terabox.com")).toEqual(["c-sg.terabox.com", "c-jp.terabox.com", "dm-data.terabox.com"]);
    expect(uploadHostCandidates([null, undefined], "https://www.terabox.com")).toEqual(["c-jp.terabox.com"]);
  });
  it("never sends a part outside terabox.com", () => {
    expect(uploadHostCandidates(["evil.example.com", "terabox.com.evil.net"], "https://www.terabox.com")).toEqual(["c-jp.terabox.com"]);
  });
  it("an unexpected answer carries TeraBox's own words", () => {
    const e = classifyErrno(31045, "upload part 1 of 1", "user not exists");
    expect(e.kind).toBe("changed");
    expect(e.message).toContain("errno 31045");
    expect(e.message).toContain("user not exists");
    expect(classifyErrno(31045, "x").message).toBe("TeraBox answered in an unexpected way (x, errno 31045).");
  });
});

describe("the TeraBox storage row", () => {
  it("has a bucket name the database accepts (storage_targets_bucket_check, migration 0009)", () => {
    expect(/^[A-Za-z0-9_-]{3,128}$/.test(TERABOX_BUCKET)).toBe(true);
  });
});


describe("moving to TeraBox once a night", () => {
  it("runs from 1 am to before 5 am in the brand's time zone", () => {
    // 17:30 UTC is 1:30 am in Singapore; 21:10 UTC is 5:10 am there.
    expect(inArchiveNight(new Date("2026-12-01T17:30:00Z"), "Asia/Singapore")).toBe(true);
    expect(inArchiveNight(new Date("2026-12-01T16:59:00Z"), "Asia/Singapore")).toBe(false);
    expect(inArchiveNight(new Date("2026-12-01T21:10:00Z"), "Asia/Singapore")).toBe(false);
    expect(inArchiveNight(new Date("2026-12-01T03:00:00Z"), "Asia/Singapore")).toBe(false);
    // India: 1:30 am IST is 20:00 UTC the day before.
    expect(inArchiveNight(new Date("2026-12-01T20:00:00Z"), "Asia/Kolkata")).toBe(true);
  });
});

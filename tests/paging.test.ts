import { describe, expect, it } from "vitest";
import { pageHref, pageOf, readPageNumber, slicePage } from "@/lib/paging";

describe("pages of a long list", () => {
  it("reads the page number safely", () => {
    expect(readPageNumber(undefined)).toBe(1);
    expect(readPageNumber("3")).toBe(3);
    expect(readPageNumber(["2", "9"])).toBe(2);
    expect(readPageNumber("-1")).toBe(1);
    expect(readPageNumber("abc")).toBe(1);
  });
  it("works out the rows of a page, and keeps a too-high page in range", () => {
    expect(pageOf("2", 45, 20)).toEqual({ page: 2, pages: 3, size: 20, from: 20, to: 39, total: 45 });
    expect(pageOf("9", 45, 20)).toMatchObject({ page: 3, from: 40, to: 44 });
    expect(pageOf(undefined, 0, 20)).toMatchObject({ page: 1, pages: 1, from: 0 });
  });
  it("slices a loaded list", () => {
    const rows = Array.from({ length: 25 }, (_, i) => i);
    expect(slicePage(rows, "2", 10).rows).toEqual([10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);
    expect(slicePage(rows, "3", 10).rows).toEqual([20, 21, 22, 23, 24]);
  });
  it("links to another page, keeping the other filters but not old messages", () => {
    expect(pageHref("/content", { view: "list", month: "2026-11", notice: "Saved", page: "2" }, "page", 3)).toBe("/content?view=list&month=2026-11&page=3");
    expect(pageHref("/content", { view: "list", page: "2" }, "page", 1)).toBe("/content?view=list");
    expect(pageHref("/needs-me", { aq: "2" }, "ap", 2, "#approve")).toBe("/needs-me?aq=2&ap=2#approve");
  });
});

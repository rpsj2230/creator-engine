import { describe, expect, it } from "vitest";
import { datedEvents, keepFeedEvent, parseIcs } from "@/lib/campaigns/festival-feed";
import { planEvents, seasonalRule } from "@/lib/campaigns/seasonal";

const ics = (rows: [string, string, string][]) =>
  ["BEGIN:VCALENDAR", ...rows.flatMap(([date, name, desc]) => ["BEGIN:VEVENT", `DTSTART;VALUE=DATE:${date}`, `SUMMARY:${name}`, `DESCRIPTION:${desc}`, "END:VEVENT"]), "END:VCALENDAR"].join("\r\n");

const INDIA = ics([
  ["20261108", "Diwali/Deepavali", "Public holiday"],
  ["20270310", "Ramzan Id (tentative)", "Public holiday"],
  ["20270209", "Ramadan Start (tentative)", "Observance"],
  ["20270322", "Holi", "Public holiday"],
  ["20270219", "Shivaji Jayanti", "Observance"],
  ["20270407", "Gudi Padwa", "Observance"],
  ["20270407", "Ugadi", "Observance"],
]);
const SG = ics([
  ["20261108", "Diwali/Deepavali", "Public holiday"],
  ["20261109", "Day off for Diwali/Deepavali", "Public holiday"],
  ["20270206", "Chinese New Year's Day", "Public holiday"],
  ["20270310", "Hari Raya Puasa (tentative)", "Public holiday"],
  ["20270401", "April Fool's Day", "Observance"],
]);

describe("festival dates read from the public holiday calendars", () => {
  const all = [...parseIcs(INDIA, "india"), ...parseIcs(SG, "singapore")];

  it("reads all-day events with their dates", () => {
    expect(parseIcs(INDIA, "india")[0]).toEqual({ date: "2026-11-08", name: "Diwali/Deepavali", feed: "india", publicHoliday: true });
  });

  it("leaves out Muslim festivals, days off, small observances and anything touching the blocked visual words", () => {
    const names = datedEvents(all, "2026-11-01", 200).map((e) => e.name);
    expect(names).not.toContain("Ramzan Id (tentative)");
    expect(names.join(" ")).not.toMatch(/Ramadan|Hari Raya|Day off|April Fool|Shivaji/);
    expect(keepFeedEvent({ date: "2027-01-01", name: "Holi", feed: "india", publicHoliday: true }, ["holi"])).toBe(false);
  });

  it("gives each festival once, with this year's date and the brand's angle, same-day festivals together", () => {
    const events = datedEvents(all, "2026-11-01", 200);
    const deepavali = events.filter((e) => e.name === "Deepavali");
    expect(deepavali).toHaveLength(1);
    expect(deepavali[0]).toMatchObject({ date: "2026-11-08", big: true });
    expect(deepavali[0].angles).toContain("Little India");
    expect(events.find((e) => e.name === "Chinese New Year")?.date).toBe("2027-02-06");
    expect(events.find((e) => e.date === "2027-04-07")?.name).toBe("Gudi Padwa / Ugadi");
  });

  it("uses the calendars' dates for the festivals they carry and the built-in list for the rest", () => {
    const events = planEvents("2026-12-01", 150, datedEvents(all, "2026-12-01", 150));
    const names = events.map((e) => e.name);
    expect(names).toContain("Chinese New Year");
    expect(events.find((e) => e.name === "Chinese New Year")?.when).toBe("2027-02-06");
    // Not in the calendars: still from the built-in list.
    expect(names).toContain("Thaipusam");
    expect(names).toContain("Indian financial year end");
    // A festival the calendars carry is never listed twice.
    expect(names.filter((n) => /Chinese New Year/.test(n))).toHaveLength(1);
    expect(seasonalRule("2026-12-01", 150, events)).toContain("Chinese New Year (Singapore, big): 2027-02-06");
  });

  it("falls back to the built-in list when the calendars cannot be read", () => {
    const names = planEvents("2026-10-05", 75, null).map((e) => e.name);
    expect(names).toContain("Deepavali");
  });
});

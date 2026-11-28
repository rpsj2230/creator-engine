// Festivals, holidays and seasons the audience lives by (Indians in
// Singapore and NRIs), so the monthly plan includes timely posts by itself:
// "How we celebrate Deepavali in Singapore", "Chinese New Year as an Indian
// in Singapore", "National Day for new citizens and PRs", "Year-end away from
// home", "ITR deadline for NRIs". A standing rule of the owner's (Settings →
// Festivals and events); pure, so the calendar is tested directly.
//
// Fixed dates are given exactly. Festivals that follow the lunar calendar
// move every year, so they carry the months they can fall in: the planner
// states this year's date and the fact checker checks it (a post never
// guesses a date).

export const SEASONAL_ACTION = "brand.seasonal_events";

export type SeasonalEvent = {
  name: string;
  // An exact date (month 1-12, day), or the months a moving festival can fall in.
  date?: { month: number; day: number };
  months?: number[];
  where: "Singapore" | "India" | "both";
  angles: string;
  // A day-of post as well as the lead-up posts (the biggest days).
  big?: boolean;
  // Dated each year by the public holiday calendars (festival-feed.ts): this
  // entry is only used when they cannot be read.
  calendar?: boolean;
};

export const SEASONAL_EVENTS: SeasonalEvent[] = [
  { name: "New Year's Day", calendar: true, date: { month: 1, day: 1 }, where: "both", angles: "resolutions that stick, a year-ahead plan with AI, how Singapore counts down (Marina Bay)", big: true },
  { name: "Pongal / Makar Sankranti / Lohri", calendar: true, months: [1], where: "both", angles: "celebrating harvest festivals away from home, Pongal in Little India, a simple family call routine" },
  { name: "Republic Day (India)", calendar: true, date: { month: 1, day: 26 }, where: "India", angles: "what it means to NRIs, Indian community events in Singapore" },
  { name: "Thaipusam", months: [1, 2], where: "Singapore", angles: "the procession in Singapore (Serangoon Road), what newcomers should know, respectful viewing" },
  { name: "Chinese New Year", calendar: true, months: [1, 2], where: "Singapore", angles: "Chinese New Year as an Indian in Singapore, red packets and etiquette for colleagues, what shuts and what stays open", big: true },
  { name: "Holi", calendar: true, months: [2, 3], where: "both", angles: "where Holi is celebrated in Singapore, safe colours, a family video call idea" },
  { name: "Indian financial year end", date: { month: 3, day: 31 }, where: "India", angles: "NRI money checklist before 31 March: NRE/NRO accounts, tax-saving deadlines, documents to keep" },
  { name: "Tamil New Year / Vaisakhi / Vishu / Gudi Padwa / Ugadi", calendar: true, months: [3, 4], where: "both", angles: "regional new years celebrated in Singapore, food and family traditions abroad" },
  { name: "Singapore income tax filing deadline", date: { month: 4, day: 18 }, where: "Singapore", angles: "filing on myTax Portal as a foreign worker or PR, common mistakes, using AI to organise documents" },
  { name: "Labour Day", calendar: true, date: { month: 5, day: 1 }, where: "Singapore", angles: "long-weekend plans, work-life balance in Singapore" },
  { name: "Vesak Day", calendar: true, months: [5, 6], where: "Singapore", angles: "a public holiday explained for newcomers, quiet long-weekend ideas" },
  { name: "June school holidays", months: [6], where: "Singapore", angles: "trips home to India, flight and visa checklists, keeping children's routines" },
  { name: "Indian income tax return deadline", date: { month: 7, day: 31 }, where: "India", angles: "do NRIs need to file ITR, NRO interest and TDS, documents and AI help to organise them" },
  { name: "Singapore National Day", calendar: true, date: { month: 8, day: 9 }, where: "Singapore", angles: "National Day for new PRs and citizens, the parade and fireworks, what Singapore taught me", big: true },
  { name: "Indian Independence Day", calendar: true, date: { month: 8, day: 15 }, where: "both", angles: "celebrating abroad, Indian community events in Singapore", big: true },
  { name: "Raksha Bandhan", calendar: true, months: [8], where: "India", angles: "sending rakhi and gifts from Singapore in time, video-call rituals" },
  { name: "Onam", calendar: true, months: [8, 9], where: "both", angles: "Onam sadhya in Singapore, Malayali community events" },
  { name: "Ganesh Chaturthi", calendar: true, months: [8, 9], where: "both", angles: "celebrating in Singapore, eco-friendly idols, temple visits" },
  { name: "Mid-Autumn Festival", months: [9, 10], where: "Singapore", angles: "lanterns and mooncakes explained for Indian newcomers, Chinatown and Gardens by the Bay" },
  { name: "Navratri and Dussehra", calendar: true, months: [9, 10], where: "both", angles: "garba nights in Singapore, fasting routines while working, Durga Puja pandals" },
  { name: "Deepavali", calendar: true, months: [10, 11], where: "both", angles: "how we celebrate Deepavali in Singapore, the Little India light-up and bazaar, sweets and gifting, sending gifts to India, a family video call", big: true },
  { name: "Year-end holidays", months: [12], where: "Singapore", angles: "year-end away from home, Christmas lights on Orchard Road, flying home in December (fares, documents)" },
  { name: "Christmas", calendar: true, date: { month: 12, day: 25 }, where: "Singapore", angles: "Orchard Road lights, office gifting etiquette, a quiet Christmas away from family", big: true },
  { name: "New Year's Eve", calendar: true, date: { month: 12, day: 31 }, where: "both", angles: "a year-in-review with AI, Marina Bay countdown, resolutions that work" },
];

const iso = (d: Date) => d.toISOString().slice(0, 10);

export type UpcomingEvent = { event: SeasonalEvent; when: string };

// The events that fall in the next `days` days from `today` (YYYY-MM-DD):
// exact dates with the date, moving festivals by the months they can fall in.
export function upcomingEvents(today: string, days = 75): UpcomingEvent[] {
  const start = new Date(`${today}T00:00:00Z`);
  const end = new Date(start.getTime() + days * 86_400_000);
  const monthsAhead = new Set<string>();
  for (let t = start.getTime(); t <= end.getTime(); t += 86_400_000) monthsAhead.add(iso(new Date(t)).slice(0, 7));
  const out: UpcomingEvent[] = [];
  for (const event of SEASONAL_EVENTS) {
    if (event.date) {
      for (const year of [start.getUTCFullYear(), start.getUTCFullYear() + 1]) {
        const at = new Date(Date.UTC(year, event.date.month - 1, event.date.day));
        if (at >= start && at <= end) out.push({ event, when: iso(at) });
      }
    } else if (event.months) {
      const hit = [...monthsAhead].filter((ym) => event.months!.includes(Number(ym.slice(5, 7))));
      if (hit.length > 0) out.push({ event, when: `in ${hit.map((ym) => new Date(`${ym}-01T00:00:00Z`).toLocaleString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" })).join(" or ")} (check this year's exact date)` });
    }
  }
  return out;
}

export type PlanEvent = { name: string; when: string; where: string; big: boolean; angles: string };

// The events for the plan: exact dates from the public holiday calendars
// when they could be read (every festival they cover), and the built-in list
// for the rest (tax and money deadlines, school holidays, the festivals the
// calendars do not carry such as Thaipusam). Without the calendars, the
// built-in list alone.
export function planEvents(today: string, days: number, dated: { date: string; name: string; angles: string; big: boolean; where: string }[] | null): PlanEvent[] {
  const builtIn = upcomingEvents(today, days)
    .filter(({ event }) => !(dated && event.calendar))
    .map(({ event, when }) => ({ name: event.name, when, where: event.where, big: Boolean(event.big), angles: event.angles }));
  const fromCalendars = (dated ?? []).map((e) => ({ name: e.name, when: e.date, where: e.where, big: e.big, angles: e.angles }));
  const sortKey = (e: PlanEvent) => (/^\d{4}-\d{2}-\d{2}$/.test(e.when) ? e.when : `${e.when.match(/\d{4}/)?.[0] ?? "9999"}-99`);
  return [...fromCalendars, ...builtIn].sort((a, b) => sortKey(a).localeCompare(sortKey(b)));
}

// The days a plan's festivals are taken from: the plan's own dates, and the
// first days after it (their lead-up posts fall inside the plan).
export const LEAD_DAYS = 10;
export function festivalWindow(from: string, to: string): { from: string; days: number } {
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  const days = Number.isFinite(start) && Number.isFinite(end) && end >= start ? Math.round((end - start) / 86_400_000) + LEAD_DAYS : 30 + LEAD_DAYS;
  return { from, days: Math.min(120, days) };
}

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

// The events that fall between two dates (and the lead-up days after them):
// an exact date inside, or a moving festival whose possible months touch them.
export function eventsBetween(events: PlanEvent[], from: string, to: string): PlanEvent[] {
  const { days } = festivalWindow(from, to);
  const last = new Date(Date.parse(`${from}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
  const months = new Set<string>();
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${last}T00:00:00Z`); t += 86_400_000) months.add(new Date(t).toISOString().slice(0, 7));
  return events.filter((e) => {
    if (/^\d{4}-\d{2}-\d{2}$/.test(e.when)) return e.when >= from && e.when <= last;
    const named = [...e.when.toLowerCase().matchAll(/([a-z]+) (\d{4})/g)].map((m) => (MONTHS.indexOf(m[1]) >= 0 ? `${m[2]}-${String(MONTHS.indexOf(m[1]) + 1).padStart(2, "0")}` : "")).filter(Boolean);
    return named.some((ym) => months.has(ym));
  });
}

// The month a plan is for, in words ("December 2026"), for the rule.
const monthWords = (iso: string) => new Date(`${iso.slice(0, 7)}-01T00:00:00Z`).toLocaleString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

// The standing rule, as given to the campaign planner. `period` names the
// dates being planned (the festivals listed are those that fall in them).
export function seasonalRule(today: string, days = 75, events: PlanEvent[] = planEvents(today, days, null), period?: { from: string; to: string }): string {
  if (events.length === 0) return "";
  const span = period ? (period.from.slice(0, 7) === period.to.slice(0, 7) ? monthWords(period.from) : `${period.from} to ${period.to}`) : "";
  return [
    `FESTIVALS AND EVENTS (a standing rule of the owner's): plan timely posts for the festivals, holidays and seasons below${span ? `, the ones that fall in the period being planned (${span}) or just after it` : " that fall in the plan's dates"}, told from the brand's own angle (an Indian living in Singapore, or an NRI). Cover each one that suits the brand; do not plan festivals outside these dates.`,
    "- Publish 3 to 10 days before each event (how to prepare, where to go in Singapore, traditions abroad, costs, family calls home); for the biggest days (marked big) also one on the day.",
    "- State this year's exact date for moving festivals, and check it: a post never guesses a date. Keep within the brand's visual rules.",
    "- Each event post is different from the brand's earlier posts about the same event (a new angle every year).",
    "Upcoming:",
    ...events.map((e) => `- ${e.name} (${e.where}${e.big ? ", big" : ""}): ${e.when}. Angles: ${e.angles}.`),
  ].join("\n");
}

export function parseSeasonalSetting(details: unknown): { enabled: boolean } {
  const d = (details ?? {}) as { enabled?: unknown };
  return { enabled: d.enabled !== false };
}

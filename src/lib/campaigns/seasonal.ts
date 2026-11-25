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
};

export const SEASONAL_EVENTS: SeasonalEvent[] = [
  { name: "New Year's Day", date: { month: 1, day: 1 }, where: "both", angles: "resolutions that stick, a year-ahead plan with AI, how Singapore counts down (Marina Bay)", big: true },
  { name: "Pongal / Makar Sankranti / Lohri", months: [1], where: "both", angles: "celebrating harvest festivals away from home, Pongal in Little India, a simple family call routine" },
  { name: "Republic Day (India)", date: { month: 1, day: 26 }, where: "India", angles: "what it means to NRIs, Indian community events in Singapore" },
  { name: "Thaipusam", months: [1, 2], where: "Singapore", angles: "the procession in Singapore (Serangoon Road), what newcomers should know, respectful viewing" },
  { name: "Chinese New Year", months: [1, 2], where: "Singapore", angles: "Chinese New Year as an Indian in Singapore, red packets and etiquette for colleagues, what shuts and what stays open", big: true },
  { name: "Holi", months: [2, 3], where: "both", angles: "where Holi is celebrated in Singapore, safe colours, a family video call idea" },
  { name: "Indian financial year end", date: { month: 3, day: 31 }, where: "India", angles: "NRI money checklist before 31 March: NRE/NRO accounts, tax-saving deadlines, documents to keep" },
  { name: "Tamil New Year / Vaisakhi / Vishu / Gudi Padwa / Ugadi", months: [3, 4], where: "both", angles: "regional new years celebrated in Singapore, food and family traditions abroad" },
  { name: "Singapore income tax filing deadline", date: { month: 4, day: 18 }, where: "Singapore", angles: "filing on myTax Portal as a foreign worker or PR, common mistakes, using AI to organise documents" },
  { name: "Labour Day", date: { month: 5, day: 1 }, where: "Singapore", angles: "long-weekend plans, work-life balance in Singapore" },
  { name: "Vesak Day", months: [5, 6], where: "Singapore", angles: "a public holiday explained for newcomers, quiet long-weekend ideas" },
  { name: "June school holidays", months: [6], where: "Singapore", angles: "trips home to India, flight and visa checklists, keeping children's routines" },
  { name: "Indian income tax return deadline", date: { month: 7, day: 31 }, where: "India", angles: "do NRIs need to file ITR, NRO interest and TDS, documents and AI help to organise them" },
  { name: "Singapore National Day", date: { month: 8, day: 9 }, where: "Singapore", angles: "National Day for new PRs and citizens, the parade and fireworks, what Singapore taught me", big: true },
  { name: "Indian Independence Day", date: { month: 8, day: 15 }, where: "both", angles: "celebrating abroad, Indian community events in Singapore", big: true },
  { name: "Raksha Bandhan", months: [8], where: "India", angles: "sending rakhi and gifts from Singapore in time, video-call rituals" },
  { name: "Onam", months: [8, 9], where: "both", angles: "Onam sadhya in Singapore, Malayali community events" },
  { name: "Ganesh Chaturthi", months: [8, 9], where: "both", angles: "celebrating in Singapore, eco-friendly idols, temple visits" },
  { name: "Mid-Autumn Festival", months: [9, 10], where: "Singapore", angles: "lanterns and mooncakes explained for Indian newcomers, Chinatown and Gardens by the Bay" },
  { name: "Navratri and Dussehra", months: [9, 10], where: "both", angles: "garba nights in Singapore, fasting routines while working, Durga Puja pandals" },
  { name: "Deepavali", months: [10, 11], where: "both", angles: "how we celebrate Deepavali in Singapore, the Little India light-up and bazaar, sweets and gifting, sending gifts to India, a family video call", big: true },
  { name: "Year-end holidays", months: [12], where: "Singapore", angles: "year-end away from home, Christmas lights on Orchard Road, flying home in December (fares, documents)" },
  { name: "Christmas", date: { month: 12, day: 25 }, where: "Singapore", angles: "Orchard Road lights, office gifting etiquette, a quiet Christmas away from family", big: true },
  { name: "New Year's Eve", date: { month: 12, day: 31 }, where: "both", angles: "a year-in-review with AI, Marina Bay countdown, resolutions that work" },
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

// The standing rule, as given to the campaign planner.
export function seasonalRule(today: string, days = 75): string {
  const events = upcomingEvents(today, days);
  if (events.length === 0) return "";
  return [
    "FESTIVALS AND EVENTS (a standing rule of the owner's): plan timely posts for the festivals, holidays and seasons below that fall in the plan's dates, told from the brand's own angle (an Indian living in Singapore, or an NRI).",
    "- Publish 3 to 10 days before each event (how to prepare, where to go in Singapore, traditions abroad, costs, family calls home); for the biggest days (marked big) also one on the day.",
    "- State this year's exact date for moving festivals, and check it: a post never guesses a date. Keep within the brand's visual rules.",
    "- Each event post is different from the brand's earlier posts about the same event (a new angle every year).",
    "Upcoming:",
    ...events.map(({ event, when }) => `- ${event.name} (${event.where}${event.big ? ", big" : ""}): ${when}. Angles: ${event.angles}.`),
  ].join("\n");
}

export function parseSeasonalSetting(details: unknown): { enabled: boolean } {
  const d = (details ?? {}) as { enabled?: unknown };
  return { enabled: d.enabled !== false };
}

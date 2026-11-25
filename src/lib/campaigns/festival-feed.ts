// Festival and holiday dates that keep themselves up to date: read from
// Google's public holiday calendars for India, Hindu festivals and Singapore
// (free, no account, published years ahead), so moving festivals get their
// exact date every year without anyone typing it. The owner's rules apply:
// Muslim festivals are left out, and so is anything touching the Brand Kit's
// blocked visual words. Pure parsing and choosing here; the fetch is in
// seasonal-server.ts.

import { blockedTerm } from "@/lib/media/visual-rules";

export const FESTIVAL_FEEDS = [
  { id: "india", url: "https://calendar.google.com/calendar/ical/en.indian%23holiday%40group.v.calendar.google.com/public/basic.ics" },
  { id: "hindu", url: "https://calendar.google.com/calendar/ical/en.hinduism%23holiday%40group.v.calendar.google.com/public/basic.ics" },
  { id: "singapore", url: "https://calendar.google.com/calendar/ical/en.singapore%23holiday%40group.v.calendar.google.com/public/basic.ics" },
] as const;
export type FeedId = (typeof FESTIVAL_FEEDS)[number]["id"];

export type FeedEvent = { date: string; name: string; feed: FeedId; publicHoliday: boolean };

// Reads the events of an iCalendar file (all-day events: DTSTART;VALUE=DATE).
export function parseIcs(text: string, feed: FeedId): FeedEvent[] {
  const unfolded = String(text ?? "").replace(/\r?\n[ \t]/g, "");
  const out: FeedEvent[] = [];
  for (const block of unfolded.split("BEGIN:VEVENT").slice(1)) {
    const body = block.split("END:VEVENT")[0];
    const date = /DTSTART(?:;VALUE=DATE)?:(\d{4})(\d{2})(\d{2})/.exec(body);
    const summary = /\nSUMMARY[^:]*:(.*)/.exec(`\n${body}`);
    if (!date || !summary) continue;
    const description = /\nDESCRIPTION[^:]*:(.*)/.exec(`\n${body}`)?.[1] ?? "";
    const name = summary[1].replace(/\\,/g, ",").replace(/\\;/g, ";").replace(/\\n/g, " ").trim();
    if (!name) continue;
    out.push({ date: `${date[1]}-${date[2]}-${date[3]}`, name, feed, publicHoliday: /public holiday/i.test(description) });
  }
  return out;
}

// The owner's rule: no Muslim festivals (their visuals would break the
// Brand Kit's visual rules). Matched on the calendars' own names.
const LEFT_OUT = /\b(ramadan|ramzan|ramazan|eid|id[- ]?ul|idul|id-e|bakri?d|bakr|muharram|ashura|milad|mawlid|prophet|hari raya|jamat|jumu|shab[- ]?e|barat|hazarat|hazrat|islamic|hijri|isra|mi'?raj|laylat|nuzul|ali's birthday|day off for hari)\b/i;
// Observances with nothing for this brand to say.
const NOT_FOR_US = /\b(april fool|day off for|second day of|easter saturday|christmas eve|holi(?:ka)? dahan|dolyatra|chaitra sukhladi|cheti chand|mesadi|vaisakhadi|naraka chaturdasi|govardhan|maharishi|shivaji|guru ravidas|ambedkar|parsi|jamshedi|nowruz|daylight|equinox|solstice|tentative)\b/i;

export function keepFeedEvent(e: FeedEvent, blocked: string[] = []): boolean {
  if (LEFT_OUT.test(e.name) || NOT_FOR_US.test(e.name)) return false;
  if (blockedTerm(e.name, blocked)) return false;
  return true;
}

// The brand's angle for the best-known days (matched by name); any other
// festival gets a general angle written from the same point of view.
const ANGLES: { match: RegExp; name?: string; angles: string; big?: boolean; where?: "Singapore" | "India" | "both" }[] = [
  { match: /diwali|deepavali/i, name: "Deepavali", angles: "how we celebrate Deepavali in Singapore, the Little India light-up and bazaar, sweets and gifting, sending gifts to India, a family video call", big: true, where: "both" },
  { match: /chinese new year/i, name: "Chinese New Year", angles: "Chinese New Year as an Indian in Singapore, red packets and etiquette with colleagues, what shuts and what stays open", big: true, where: "Singapore" },
  { match: /national day/i, angles: "National Day for new PRs and citizens, the parade and fireworks, what Singapore taught me", big: true, where: "Singapore" },
  { match: /independence day/i, angles: "celebrating India's Independence Day abroad, Indian community events in Singapore", big: true, where: "both" },
  { match: /republic day/i, angles: "what Republic Day means to NRIs, Indian community events in Singapore", where: "India" },
  { match: /^christmas( day)?$/i, name: "Christmas", angles: "Orchard Road lights, office gifting etiquette, a quiet Christmas away from family", big: true, where: "Singapore" },
  { match: /new year.?s day/i, name: "New Year's Day", angles: "resolutions that stick, a year-ahead plan with AI, the Marina Bay countdown", big: true, where: "both" },
  { match: /new year.?s eve/i, name: "New Year's Eve", angles: "a year-in-review with AI, Marina Bay countdown, resolutions that work", where: "both" },
  { match: /^holi$/i, angles: "where Holi is celebrated in Singapore, safe colours, a family video call idea", big: true, where: "both" },
  { match: /pongal|makar sankranti|lohri|bihu/i, angles: "harvest festivals away from home, Pongal in Little India, food and a family call routine", where: "both" },
  { match: /onam/i, angles: "Onam sadhya in Singapore, Malayali community events", where: "both" },
  { match: /ganesh|vinayaka/i, angles: "celebrating Ganesh Chaturthi in Singapore, eco-friendly idols, temple visits", where: "both" },
  { match: /navratri|durga|dussehra|vijaya/i, angles: "garba nights and Durga Puja in Singapore, fasting routines while working", where: "both" },
  { match: /raksha|rakhi/i, angles: "sending rakhi and gifts from Singapore in time, video-call rituals", where: "India" },
  { match: /janmashtami/i, angles: "Janmashtami at Singapore temples, traditions for children abroad", where: "both" },
  { match: /vesak/i, angles: "Vesak Day explained for newcomers, a quiet long weekend", where: "Singapore" },
  { match: /good friday|easter/i, angles: "the long weekend in Singapore, short trips and plans", where: "Singapore" },
  { match: /labou?r day/i, angles: "long-weekend plans, work-life balance in Singapore", where: "Singapore" },
  { match: /total defen[cs]e day/i, angles: "what Total Defence means for new residents in Singapore", where: "Singapore" },
  { match: /guru nanak/i, angles: "Gurpurab in Singapore's gurdwaras, langar and seva abroad", where: "both" },
  { match: /maha shivaratri/i, angles: "Maha Shivaratri at Singapore temples, fasting while working", where: "both" },
  { match: /ugadi|gudi padwa|vishu|vaisakhi|tamil new year|puthandu/i, angles: "regional new years celebrated in Singapore, food and family traditions abroad", where: "both" },
  { match: /rama navami|mahavir|buddha purnima|chhat|bhai duj|karva|vasant panchami/i, angles: "how the festival is kept in Singapore, traditions abroad, a family call home", where: "both" },
];

export type DatedEvent = { date: string; name: string; angles: string; big: boolean; where: "Singapore" | "India" | "both"; source: "calendar" };

// The feed's events from `today` to `days` ahead, kept by the owner's rules,
// one per festival and date, with the brand's angle for each.
export function datedEvents(events: FeedEvent[], today: string, days: number, blocked: string[] = []): DatedEvent[] {
  const end = new Date(new Date(`${today}T00:00:00Z`).getTime() + days * 86_400_000).toISOString().slice(0, 10);
  const byKey = new Map<string, DatedEvent>();
  for (const e of events) {
    if (e.date < today || e.date > end || !keepFeedEvent(e, blocked)) continue;
    const known = ANGLES.find((a) => a.match.test(e.name));
    // Indian observances that are not known festivals and not public holidays are left out (too many small days).
    if (!known && !e.publicHoliday && e.feed !== "hindu") continue;
    const name = known?.name ?? e.name.replace(/\s*\(.*?\)\s*/g, " ").trim();
    const key = `${name.toLowerCase()}|${e.date}`;
    if (byKey.has(key)) continue;
    byKey.set(key, {
      date: e.date,
      name,
      angles: known?.angles ?? `how ${name} is celebrated by Indians in Singapore, traditions abroad, a family call home`,
      big: Boolean(known?.big),
      where: known?.where ?? (e.feed === "singapore" ? "Singapore" : "both"),
      source: "calendar",
    });
  }
  // Festivals on the same day with the same angle are one event ("Gudi Padwa / Ugadi").
  const merged = new Map<string, DatedEvent>();
  for (const e of [...byKey.values()].sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name))) {
    const key = `${e.date}|${e.angles}`;
    const same = merged.get(key);
    if (same) merged.set(key, { ...same, name: `${same.name} / ${e.name}`, big: same.big || e.big });
    else merged.set(key, e);
  }
  return [...merged.values()];
}

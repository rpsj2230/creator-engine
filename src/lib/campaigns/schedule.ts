// Dates for a campaign's posts. Pure, so the spacing rules can be tested.
const DAY = 86_400_000;

// Spreads posts evenly from the start to the end date, inclusive, with at
// most `perDay` on any one day (the posting schedule's times in a day). When
// the dates hold fewer posts than that, the rest go on the days after the
// end, so posts are never piled onto one day.
export const MAX_POSTS_PER_DAY = 3;
export function spreadDates(startIso: string, endIso: string, count: number, perDay = MAX_POSTS_PER_DAY): string[] {
  if (count <= 0) return [];
  const cap = Math.max(1, Math.floor(perDay));
  const start = Date.parse(`${startIso}T00:00:00Z`);
  const end = Math.max(start, Date.parse(`${endIso}T00:00:00Z`));
  const days = Math.round((end - start) / DAY) + 1;
  const used = new Map<number, number>();
  const take = (offset: number) => used.set(offset, (used.get(offset) ?? 0) + 1);
  const free = (offset: number) => (used.get(offset) ?? 0) < cap;
  const offsets: number[] = [];
  for (let i = 0; i < count; i += 1) {
    const wanted = count === 1 ? 0 : Math.round((i * (days - 1)) / (count - 1));
    let offset = -1;
    // The nearest day with room, inside the dates: later first, then earlier.
    for (let d = wanted; d < days && offset < 0; d += 1) if (free(d)) offset = d;
    for (let d = wanted - 1; d >= 0 && offset < 0; d -= 1) if (free(d)) offset = d;
    // The dates are full: carry on after the end.
    for (let d = days; offset < 0; d += 1) if (free(d)) offset = d;
    take(offset);
    offsets.push(offset);
  }
  return offsets.sort((a, b) => a - b).map((offset) => new Date(start + offset * DAY).toISOString().slice(0, 10));
}

// A campaign without dates runs for 30 days from today.
export function defaultWindow(today: Date, startsOn: string | null, endsOn: string | null): { start: string; end: string } {
  const start = startsOn ?? today.toISOString().slice(0, 10);
  const end = endsOn ?? new Date(Date.parse(`${start}T00:00:00Z`) + 29 * DAY).toISOString().slice(0, 10);
  return { start, end };
}

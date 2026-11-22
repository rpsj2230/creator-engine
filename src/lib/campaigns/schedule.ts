// Dates for a campaign's posts. Pure, so the spacing rules can be tested.
const DAY = 86_400_000;

// Spreads posts evenly from the start to the end date, inclusive.
export function spreadDates(startIso: string, endIso: string, count: number): string[] {
  if (count <= 0) return [];
  const start = Date.parse(`${startIso}T00:00:00Z`);
  const end = Math.max(start, Date.parse(`${endIso}T00:00:00Z`));
  const span = Math.round((end - start) / DAY);
  const dates: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const offset = count === 1 ? 0 : Math.round((i * span) / (count - 1));
    dates.push(new Date(start + offset * DAY).toISOString().slice(0, 10));
  }
  return dates;
}

// A campaign without dates runs for 30 days from today.
export function defaultWindow(today: Date, startsOn: string | null, endsOn: string | null): { start: string; end: string } {
  const start = startsOn ?? today.toISOString().slice(0, 10);
  const end = endsOn ?? new Date(Date.parse(`${start}T00:00:00Z`) + 29 * DAY).toISOString().slice(0, 10);
  return { start, end };
}

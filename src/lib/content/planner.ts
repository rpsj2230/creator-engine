import type { Pillar } from "@/lib/types";

export type PlannerIdea = { id: string; title: string; pillar_id: string | null; status: string };
export type PlannedItem = { pillarId: string; ideaId: string; title: string; date: string };
export type PlanGap = { pillarId: string; pillarName: string; wanted: number; missing: number };
export type MonthPlan = { items: PlannedItem[]; gaps: PlanGap[]; allocation: { pillarId: string; pillarName: string; slots: number }[] };

// The pillars content is actually assigned to: sub-pillars where they
// exist, otherwise the top-level pillar itself. Only approved pillars count.
export function leafPillars(pillars: Pillar[]): Pillar[] {
  const approved = pillars.filter((p) => p.status === "approved" && Number(p.target_share) > 0);
  const top = approved.filter((p) => !p.parent_id).sort((a, b) => a.sort_order - b.sort_order);
  return top.flatMap((parent) => {
    const children = approved.filter((p) => p.parent_id === parent.id).sort((a, b) => a.sort_order - b.sort_order);
    return children.length > 0 ? children : [parent];
  });
}

// Splits a number of slots across pillars in proportion to their approved
// shares (largest-remainder method), so the month honours the brand's mix.
export function allocateSlots(leaves: Pillar[], count: number): Map<string, number> {
  const total = leaves.reduce((sum, p) => sum + Number(p.target_share), 0);
  const result = new Map<string, number>();
  if (total <= 0 || count <= 0) return result;
  const exact = leaves.map((p) => ({ id: p.id, value: (Number(p.target_share) / total) * count }));
  let assigned = 0;
  for (const entry of exact) {
    result.set(entry.id, Math.floor(entry.value));
    assigned += Math.floor(entry.value);
  }
  const byRemainder = [...exact].sort((a, b) => (b.value % 1) - (a.value % 1) || exact.indexOf(a) - exact.indexOf(b));
  for (let i = 0; assigned < count; i += 1, assigned += 1) {
    const id = byRemainder[i % byRemainder.length].id;
    result.set(id, result.get(id)! + 1);
  }
  return result;
}

function isoDate(year: number, month: number, day: number) {
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

// Builds the month's plan from real ideas only. Where a pillar has too few
// ideas the plan reports a gap instead of inventing filler topics.
export function planMonth(input: {
  pillars: Pillar[];
  ideas: PlannerIdea[];
  year: number;
  month: number; // 1 to 12
  count: number;
  firstDay?: number;
  // Weekdays posts may go on (0 = Sunday … 6 = Saturday). All days when not given.
  postingDays?: number[];
}): MonthPlan {
  const leaves = leafPillars(input.pillars);
  const slots = allocateSlots(leaves, input.count);
  const topOf = (p: Pillar) => p.parent_id ?? p.id;

  const queues = leaves.map((pillar) => {
    const wanted = slots.get(pillar.id) ?? 0;
    // Shortlisted ideas are used first, then other open ideas.
    const available = input.ideas
      .filter((i) => i.pillar_id === pillar.id && (i.status === "shortlisted" || i.status === "new"))
      .sort((a, b) => Number(b.status === "shortlisted") - Number(a.status === "shortlisted"));
    return { pillar, wanted, picked: available.slice(0, wanted) };
  });

  // Interleave pillars so neighbouring days alternate between top-level
  // pillars rather than running one subject for a week.
  const groups = new Map<string, { pillar: Pillar; idea: PlannerIdea }[]>();
  for (const queue of queues) {
    for (const idea of queue.picked) {
      const key = topOf(queue.pillar);
      groups.set(key, [...(groups.get(key) ?? []), { pillar: queue.pillar, idea }]);
    }
  }
  const ordered: { pillar: Pillar; idea: PlannerIdea }[] = [];
  const lists = [...groups.values()];
  while (lists.some((l) => l.length > 0)) {
    lists.sort((a, b) => b.length - a.length);
    for (const list of lists) {
      const next = list.shift();
      if (next) ordered.push(next);
    }
  }

  const daysInMonth = new Date(Date.UTC(input.year, input.month, 0)).getUTCDate();
  const first = Math.min(Math.max(input.firstDay ?? 1, 1), daysInMonth);
  // The days of the month a post may go on: only the brand's posting days. If
  // none of the remaining days qualifies, every remaining day is used rather
  // than planning nothing.
  const wanted = input.postingDays && input.postingDays.length > 0 ? new Set(input.postingDays) : null;
  const remaining = Array.from({ length: daysInMonth - first + 1 }, (_, i) => first + i);
  const allowed = wanted ? remaining.filter((day) => wanted.has(new Date(Date.UTC(input.year, input.month - 1, day)).getUTCDay())) : remaining;
  const days = allowed.length > 0 ? allowed : remaining;
  const span = days.length;
  const items = ordered.map((entry, index) => ({
    pillarId: entry.pillar.id,
    ideaId: entry.idea.id,
    title: entry.idea.title,
    date: isoDate(input.year, input.month, days[Math.min(span - 1, Math.floor((index * span) / Math.max(ordered.length, 1)))]),
  }));

  return {
    items,
    gaps: queues
      .filter((q) => q.picked.length < q.wanted)
      .map((q) => ({ pillarId: q.pillar.id, pillarName: q.pillar.name, wanted: q.wanted, missing: q.wanted - q.picked.length })),
    allocation: queues.map((q) => ({ pillarId: q.pillar.id, pillarName: q.pillar.name, slots: q.wanted })),
  };
}

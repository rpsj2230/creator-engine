// Pillars for a drop-down list: each main pillar followed by its own
// sub-pillars (in their saved order), so a sub-pillar is never shown under
// another main pillar. Sub-pillars whose main pillar is not in the list come
// last. Pure.
export type PillarLike = { id: string; name: string; parent_id: string | null; sort_order?: number | null };

export function pillarOptions<P extends PillarLike>(pillars: P[]): { pillar: P; sub: boolean }[] {
  const order = (a: P, b: P) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.name.localeCompare(b.name);
  const ids = new Set(pillars.map((p) => p.id));
  const tops = pillars.filter((p) => !p.parent_id || !ids.has(p.parent_id)).sort(order);
  const out: { pillar: P; sub: boolean }[] = [];
  for (const top of tops) {
    out.push({ pillar: top, sub: Boolean(top.parent_id) });
    for (const child of pillars.filter((p) => p.parent_id === top.id).sort(order)) out.push({ pillar: child, sub: true });
  }
  return out;
}

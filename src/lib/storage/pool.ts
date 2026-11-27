// Chooses which storage target receives a new file. Pure, so the rules can be
// tested without any network access.

export type PoolTarget = {
  id: string;
  name: string;
  capacityBytes: number;
  usedBytes: number;
  enabled: boolean;
  priority: number;
};

// Lower priority numbers are preferred. Within a priority, the emptiest target
// wins, so files spread evenly. A target that would overflow is skipped.
export function pickTarget(targets: PoolTarget[], sizeBytes: number): PoolTarget | null {
  const eligible = targets.filter((t) => t.enabled && t.capacityBytes > 0 && t.usedBytes + sizeBytes <= t.capacityBytes);
  if (eligible.length === 0) return null;
  eligible.sort(
    (a, b) =>
      a.priority - b.priority ||
      a.usedBytes / a.capacityBytes - b.usedBytes / b.capacityBytes ||
      a.name.localeCompare(b.name),
  );
  return eligible[0];
}

export function poolSummary(targets: PoolTarget[]) {
  const capacity = targets.reduce((sum, t) => sum + t.capacityBytes, 0);
  const used = targets.reduce((sum, t) => sum + t.usedBytes, 0);
  return { capacity, used, free: Math.max(0, capacity - used) };
}

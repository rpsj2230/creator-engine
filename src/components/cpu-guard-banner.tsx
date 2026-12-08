import { cpuGuardState } from "@/lib/cpu-guard";
import { CPU_STAGE, guardBanner } from "@/lib/cpu-guard-core";

// The line at the top of every page once 60% of Vercel's monthly computing
// allowance is used (cpu-guard-core.ts). Its data-cpu-stage also tells the
// pages that refresh themselves to stop doing so in slow mode (auto-refresh.tsx).
export async function CpuGuardBanner({ zone }: { zone: string }) {
  const state = await cpuGuardState();
  const banner = state ? guardBanner(state, zone) : null;
  if (!state || !banner) return null;
  return (
    <div
      role="status"
      data-cpu-stage={state.stage}
      className={`mb-4 rounded-lg border px-3 py-2 text-sm ${state.stage >= CPU_STAGE.stop ? "border-danger" : "border-warn"}`}
    >
      {banner.text}
    </div>
  );
}

// The outcome of asking every switched-on model one tiny question. It proves
// which models answer right now, and it teaches the router: every answer and
// every failure is recorded, and models that just answered are tried first.
// Pure, so the wording is tested.

export type ProbeResult = { model: string; provider: string; ok: boolean; ms: number; error?: string; paid: boolean };

const short = (model: string): string => model.split("/").pop() ?? model;
const why = (error: string | undefined): string => {
  const text = (error ?? "").replace(/\s+/g, " ");
  if (/timed out|timeout|aborted/i.test(text)) return "too slow";
  if (/\b429\b|rate.?limit|quota/i.test(text)) return "over its free limit";
  if (/\b401\b|\b403\b|unauthor|forbidden|invalid.*key/i.test(text)) return "key refused";
  if (/\b404\b|not found|no longer|does not exist/i.test(text)) return "no longer offered";
  if (/empty|no content|no answer/i.test(text)) return "empty answer";
  return text.slice(0, 60) || "failed";
};

export function probeSummary(results: ProbeResult[], skippedPaid = 0): string {
  if (results.length === 0) return skippedPaid > 0 ? "Only paid models are switched on, and they are not tested unless there is a budget for them." : "No model is switched on yet.";
  const ok = results.filter((r) => r.ok).sort((a, b) => a.ms - b.ms);
  const failed = results.filter((r) => !r.ok);
  const answered = ok.length > 0 ? `${ok.length} of ${results.length} models answered: ${ok.slice(0, 8).map((r) => `${short(r.model)} (${(r.ms / 1000).toFixed(1)} s)`).join(", ")}${ok.length > 8 ? ", …" : ""}.` : `None of the ${results.length} models answered.`;
  const rest = failed.length > 0 ? ` ${failed.length} did not: ${failed.slice(0, 8).map((r) => `${short(r.model)} (${why(r.error)})`).join(", ")}${failed.length > 8 ? ", …" : ""}.` : "";
  const next =
    ok.length === 0
      ? " Until one answers, posts come from your evergreen bank and the ready-made library. Check each provider's key under AI Gateway, or add another free provider."
      : ok.length === 1
        ? " Work now goes to that model first. With only one answering there is no spare: add another free provider."
        : " Work now goes to the ones that answered, fastest first; the others are kept as a last resort and return by themselves when they answer again.";
  const paid = skippedPaid > 0 ? ` ${skippedPaid} paid model${skippedPaid === 1 ? " was" : "s were"} not tested, because the monthly AI budget is $0.` : "";
  return `${answered}${rest}${next}${paid}`;
}

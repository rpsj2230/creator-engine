"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { groupIntoCampaign } from "@/app/new-post-actions";
import { showActionToast } from "./action-toast";

// Under a list of posts (inside its <form>, whose rows have checkboxes named
// "ids"): put the ticked posts into one campaign, or take them out of any.
export function GroupIntoCampaign({ campaigns }: { campaigns: { id: string; name: string }[] }) {
  const router = useRouter();
  const ref = useRef<HTMLDivElement>(null);
  const [pick, setPick] = useState("");
  const [pending, startTransition] = useTransition();
  const run = () => {
    const ids = Array.from(ref.current?.closest("form")?.querySelectorAll<HTMLInputElement>('input[type="checkbox"][name="ids"]') ?? [])
      .filter((b) => b.checked)
      .map((b) => b.value);
    if (ids.length === 0) {
      showActionToast(false, "Tick at least one post first.");
      return;
    }
    if (!pick) {
      showActionToast(false, "Choose a campaign first.");
      return;
    }
    const data = new FormData();
    for (const id of ids) data.append("ids", id);
    data.set("campaign_id", pick);
    startTransition(async () => {
      const result = await groupIntoCampaign(data).catch(() => ({ ok: false, message: "That did not go through. Try again." }));
      showActionToast(result.ok, result.message);
      if (result.ok) router.refresh();
    });
  };
  return (
    <div ref={ref} className="flex flex-wrap items-center gap-2 text-sm">
      <select aria-label="Campaign for the ticked posts" value={pick} onChange={(e) => setPick(e.target.value)} className="input h-9 w-auto py-1">
        <option value="">Move ticked posts to…</option>
        <option value="none">Not in a campaign (single posts)</option>
        {campaigns.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </select>
      <button type="button" className="btn-secondary min-h-9 px-3" disabled={pending} onClick={run}>
        {pending ? "Moving…" : "Move"}
      </button>
    </div>
  );
}

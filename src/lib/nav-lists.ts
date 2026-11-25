import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { readNeedsMe } from "@/lib/needs-me";
import { STATUS_LABEL } from "@/lib/content/labels";

// Previous / next on a post's page follows the list it was opened from. The
// list travels in the address (?from=…), so it survives reloads, new tabs and
// browsers that keep no session storage, and each list is worked out here in
// the same order as on its own page.

export type NavItem = { href: string; title: string };
export type NavList = { key: string; name: string; items: NavItem[] };

const item = (r: { id: string; title: string }): NavItem => ({ href: `/content/${r.id}`, title: r.title });
const KEY = /^(nm-(schedule|approve|edit|building)|awaiting|undated|month-\d{4}-\d{2}|campaign-[0-9a-f-]{36})$/;

export const navQuery = (from: string | null | undefined): string => (from && KEY.test(from) ? `?from=${from}` : "");

export async function navList(db: SupabaseClient, brand: { id: string; role: string; timezone?: string | null }, from: string | null | undefined): Promise<NavList | null> {
  if (!from || !KEY.test(from)) return null;
  if (from.startsWith("nm-")) {
    const needs = await readNeedsMe(db, brand);
    const group = from.slice(3) as "schedule" | "approve" | "edit" | "building";
    const name = { schedule: "Needs me · Ready to schedule", approve: "Needs me · Approve posts", edit: "Needs me · Fix and approve", building: "Needs me · Being made" }[group];
    return { key: from, name, items: needs[group].map(item) };
  }
  const posts = () => db.from("content_items").select("id, title").eq("brand_id", brand.id);
  if (from === "awaiting") {
    const { data } = await posts().eq("status", "ready_for_approval").order("proposed_date", { ascending: true, nullsFirst: false }).order("created_at", { ascending: false }).limit(400);
    return { key: from, name: `Posts · ${STATUS_LABEL.ready_for_approval}`, items: ((data ?? []) as { id: string; title: string }[]).map(item) };
  }
  if (from === "undated") {
    const { data } = await posts().is("proposed_date", null).order("created_at", { ascending: false }).limit(300);
    return { key: from, name: "Posts · Without a date", items: ((data ?? []) as { id: string; title: string }[]).map(item) };
  }
  if (from.startsWith("month-")) {
    const month = from.slice(6);
    const [y, m] = month.split("-").map(Number);
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const { data } = await posts().gte("proposed_date", `${month}-01`).lte("proposed_date", `${month}-${String(last).padStart(2, "0")}`).order("proposed_date").limit(500);
    const label = new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-SG", { month: "long", year: "numeric", timeZone: "UTC" });
    return { key: from, name: `Posts · ${label}`, items: ((data ?? []) as { id: string; title: string }[]).map(item) };
  }
  if (from.startsWith("campaign-")) {
    const id = from.slice(9);
    const [{ data: campaign }, { data }] = await Promise.all([
      db.from("campaigns").select("name").eq("id", id).eq("brand_id", brand.id).maybeSingle(),
      posts().eq("campaign_id", id).order("proposed_date", { nullsFirst: false }).limit(500),
    ]);
    return { key: from, name: `Campaign · ${String((campaign as { name?: string } | null)?.name ?? "")}`, items: ((data ?? []) as { id: string; title: string }[]).map(item) };
  }
  return null;
}

import type { Metadata } from "next";
import Link from "@/components/app-link";
import { Pager } from "@/components/pager";
import { pageOf } from "@/lib/paging";
import { markNotificationsRead } from "@/app/actions";
import { getActiveBrand } from "@/lib/brand";
import { createClient } from "@/lib/supabase/server";
import { ALERT_FILTER, isAlert } from "@/lib/alerts";
import { PushToggle } from "@/components/push-toggle";

export const metadata: Metadata = { title: "Notifications" };

type Notification = {
  id: string;
  type: string;
  severity: "info" | "warning" | "critical";
  title: string;
  body: string | null;
  link: string | null;
  read_at: string | null;
  created_at: string;
};

type Params = Record<string, string | string[] | undefined>;

export default async function NotificationsPage({ searchParams }: { searchParams: Promise<Params> }) {
  const params = await searchParams;
  const brand = await getActiveBrand();
  const supabase = await createClient();
  // Alerts (something broke, or needs you before a deadline) and Activity
  // (what the app did: a video ready, a post published…), one page at a time.
  const tab = params.tab === "activity" ? "activity" : "alerts";
  const alertsOnly = <T extends { or: (f: string) => T }>(q: T) => q.or(ALERT_FILTER);
  const base = () => supabase.from("notifications").select("id", { count: "exact", head: true }).eq("brand_id", brand.id);
  const [{ count: alertTotal }, { count: alertUnread }, { count: activityUnread }, { count: allTotal }] = await Promise.all([
    alertsOnly(base()),
    alertsOnly(base().is("read_at", null)),
    base().is("read_at", null),
    base(),
  ]);
  const unreadAlerts = alertUnread ?? 0;
  const unreadActivity = Math.max(0, (activityUnread ?? 0) - unreadAlerts);
  const total = tab === "alerts" ? (alertTotal ?? 0) : Math.max(0, (allTotal ?? 0) - (alertTotal ?? 0));
  const page = pageOf(params.page, total);
  // Activity is everything that is not an alert: read a window and keep the non-alerts.
  let items: Notification[] = [];
  if (tab === "alerts") {
    const { data, error } = await alertsOnly(supabase.from("notifications").select("id, type, severity, title, body, link, read_at, created_at").eq("brand_id", brand.id))
      .order("created_at", { ascending: false })
      .range(page.from, page.from + page.size - 1);
    if (error) throw new Error(error.message);
    items = (data ?? []) as Notification[];
  } else {
    const { data, error } = await supabase
      .from("notifications")
      .select("id, type, severity, title, body, link, read_at, created_at")
      .eq("brand_id", brand.id)
      .order("created_at", { ascending: false })
      .range(0, Math.min(2000, page.from + page.size * 4 + 400));
    if (error) throw new Error(error.message);
    items = ((data ?? []) as Notification[]).filter((n) => !isAlert(n)).slice(page.from, page.from + page.size);
  }
  const unread = tab === "alerts" ? unreadAlerts : unreadActivity;

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold">Notifications</h1>
        {unread > 0 && (
          <form action={markNotificationsRead}>
            <input type="hidden" name="scope" value={tab} />
            <button className="btn-secondary">Mark {unread} {tab === "alerts" ? "alert" : "update"}{unread === 1 ? "" : "s"} as read</button>
          </form>
        )}
      </div>
      <p className="hint mb-4">
        Alerts are what needs you: something broke, or a post is due and not ready. Only alerts are counted on the bell, in the menu and on the app&apos;s
        icon. Activity is a log of what the app did by itself (a video made, a post published), with no count.
      </p>
      {brand.role === "owner" && <PushToggle />}
      <div className="mb-4 flex overflow-hidden rounded-lg border border-border text-sm font-medium" role="tablist">
        <Link href="/notifications" role="tab" aria-selected={tab === "alerts"} className={`min-h-9 px-4 leading-9 ${tab === "alerts" ? "bg-accent text-accent-text" : "bg-surface hover:bg-surface-2"}`}>
          Alerts{unreadAlerts > 0 ? ` (${unreadAlerts})` : ""}
        </Link>
        <Link href="/notifications?tab=activity" role="tab" aria-selected={tab === "activity"} className={`min-h-9 px-4 leading-9 ${tab === "activity" ? "bg-accent text-accent-text" : "bg-surface hover:bg-surface-2"}`}>
          Activity
        </Link>
      </div>
      {items.length === 0 ? (
        <p className="hint card">{tab === "alerts" ? "No alerts: nothing is broken and nothing is due." : "Nothing yet."}</p>
      ) : (
        <ul className="space-y-2">
          {items.map((item) => (
            <li key={item.id} className={`card ${item.read_at ? "opacity-70" : ""} ${tab === "alerts" && !item.read_at ? (item.severity === "critical" ? "border-danger" : "border-warn") : ""}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-semibold">
                  {!item.read_at && <span className={`mr-2 inline-block h-2 w-2 rounded-full ${tab === "alerts" ? "bg-warn" : "bg-accent"}`} aria-label="Unread" />}
                  {item.title}
                </h2>
                <span className="hint">
                  {new Date(item.created_at).toLocaleString("en-SG", { dateStyle: "medium", timeStyle: "short" })}
                </span>
              </div>
              {item.body && <p className="mt-1 text-sm">{item.body}</p>}
              {item.link && (
                <Link href={item.link} className="mt-2 inline-block text-sm font-semibold text-accent">Open</Link>
              )}
            </li>
          ))}
        </ul>
      )}
      <Pager page={page} path="/notifications" params={params} label={tab === "alerts" ? "alerts" : "updates"} />
    </div>
  );
}

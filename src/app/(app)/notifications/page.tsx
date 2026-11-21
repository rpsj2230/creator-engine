import type { Metadata } from "next";
import Link from "next/link";
import { markNotificationsRead } from "@/app/actions";
import { getActiveBrand } from "@/lib/brand";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Notifications" };

type Notification = {
  id: string;
  severity: "info" | "warning" | "critical";
  title: string;
  body: string | null;
  link: string | null;
  read_at: string | null;
  created_at: string;
};

export default async function NotificationsPage() {
  const brand = await getActiveBrand();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("notifications")
    .select("id, severity, title, body, link, read_at, created_at")
    .eq("brand_id", brand.id)
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) throw new Error(error.message);
  const items = (data ?? []) as Notification[];
  const unread = items.filter((n) => !n.read_at).length;

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold">Notifications</h1>
        {unread > 0 && (
          <form action={markNotificationsRead}>
            <button className="btn-secondary">Mark all {unread} as read</button>
          </form>
        )}
      </div>
      {items.length === 0 ? (
        <p className="hint">Nothing needs your attention.</p>
      ) : (
        <ul className="space-y-2">
          {items.map((item) => (
            <li key={item.id} className={`card ${item.read_at ? "opacity-70" : ""}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-semibold">
                  {!item.read_at && <span className="mr-2 inline-block h-2 w-2 rounded-full bg-accent" aria-label="Unread" />}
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
    </div>
  );
}

import type { Metadata } from "next";
import Link from "@/components/app-link";
import { getActiveBrand } from "@/lib/brand";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";
import { readConnections } from "@/lib/connections";
import { GROUPS, STATE_TEXT, sortRows, summary, type ConnState } from "@/lib/connections-core";

export const metadata: Metadata = { title: "Connections" };
export const maxDuration = 60;

const BADGE: Record<ConnState, string> = {
  ok: "border-ok text-ok",
  needs: "border-danger text-danger",
  warn: "border-warn text-warn",
  connect: "border-accent text-accent",
  off: "text-muted",
  optional: "text-muted",
};

// Everything the app is connected to or relies on, in one place: the
// accounts you connect, the AI providers, storage, and what runs by itself.
export default async function ConnectionsPage() {
  const brand = await getActiveBrand();
  if (brand.role !== "owner" || !adminConfigured()) {
    return (
      <div className="max-w-3xl">
        <h1 className="mb-4 text-2xl font-bold">Connections</h1>
        <p className="hint card">Only the brand owner can see the connections.</p>
      </div>
    );
  }
  const admin = createAdminClient();
  const { data: owner } = await admin.from("brands").select("created_by, name, timezone").eq("id", brand.id).single();
  const rows = await readConnections(admin, { id: brand.id, name: owner?.name ?? brand.name, created_by: owner?.created_by ?? "", timezone: owner?.timezone ?? null });
  const count = summary(rows);

  return (
    <div className="max-w-4xl">
      <h1 className="text-2xl font-bold">Connections</h1>
      <p className="hint mb-4 mt-1">
        Every account, key and background job the app uses, and everything waiting for you to connect (marked “To connect”, with the steps):
        what it is for, whether it works, and what to do. For the full health report, see <Link href="/system-check" className="text-accent hover:underline">System check</Link>.
      </p>
      <div className="mb-6 flex flex-wrap gap-2 text-sm">
        {count.needs > 0 && <span className="badge border-danger text-danger">{count.needs} need you</span>}
        {count.warn > 0 && <span className="badge border-warn text-warn">{count.warn} to check</span>}
        {count.connect > 0 && <span className="badge border-accent text-accent">{count.connect} to connect</span>}
        <span className="badge border-ok text-ok">{count.ok} working</span>
        {count.off > 0 && <span className="badge text-muted">{count.off} switched off</span>}
      </div>

      {GROUPS.map((group) => {
        const list = sortRows(rows.filter((r) => r.group === group.id));
        if (list.length === 0) return null;
        return (
          <section key={group.id} className="mb-6">
            <h2 className="text-lg font-semibold">{group.title}</h2>
            <p className="hint mb-2 text-sm">{group.about}</p>
            <ul className="card divide-y divide-border p-0">
              {list.map((row) => (
                <li key={row.key} className="flex flex-wrap items-start gap-x-3 gap-y-1 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">
                      {row.href ? (
                        <Link href={row.href} className="hover:underline">
                          {row.name}
                        </Link>
                      ) : (
                        row.name
                      )}
                      <span className="hint text-xs font-normal"> · {row.purpose}</span>
                    </p>
                    <p className="hint text-sm">{row.detail}</p>
                    {row.fix && row.state !== "ok" && <p className="mt-1 text-sm">What to do: {row.fix}</p>}
                  </div>
                  <span className={`badge shrink-0 ${BADGE[row.state]}`}>{STATE_TEXT[row.state]}</span>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

import Link from "@/components/app-link";
import { ActionToaster } from "@/components/action-toast";
import { cookies } from "next/headers";
import { Bell, Plus } from "lucide-react";
import { signOut, switchBrand } from "@/app/actions";
import { ACTIVE_BRAND_COOKIE, getBrands, getUser } from "@/lib/brand";
import { createClient } from "@/lib/supabase/server";
import { SidebarNav } from "@/components/shell/nav";
import { MobileNav } from "@/components/shell/mobile-nav";
import { BusyIndicator } from "@/components/busy-indicator";
import { needsMeCounts } from "@/lib/needs-me";
import { ALERT_FILTER } from "@/lib/alerts";
import { AppBadge } from "@/components/app-badge";
import { CpuGuardBanner } from "@/components/cpu-guard-banner";
import { cache, Suspense } from "react";

type ActiveBrand = { id: string; role: string; timezone?: string | null };

// The menu's counts (unread alerts, what waits for the owner), read once per
// request. They are shown in Suspense boundaries, so every page appears at
// once and the counts fill in a moment later.
const readCounts = cache(async (brand: ActiveBrand): Promise<{ unread: number; needsMe: number; setup: number; setupBy: Record<string, number> }> => {
  const supabase = await createClient();
  const [{ count }, needs] = await Promise.all([
    supabase.from("notifications").select("id", { count: "exact", head: true }).eq("brand_id", brand.id).is("read_at", null).or(ALERT_FILTER),
    needsMeCounts(supabase, brand).catch(() => ({ total: 0, setup: 0, setupBy: {} as Record<string, number> })),
  ]);
  return { unread: count ?? 0, needsMe: needs.total, setup: needs.setup, setupBy: needs.setupBy ?? {} };
});

async function CountedSidebarNav({ brand }: { brand: ActiveBrand }) {
  const { unread, needsMe, setup, setupBy } = await readCounts(brand);
  return <SidebarNav unread={unread} needsMe={needsMe} setupAttention={setup} setupBy={setupBy} />;
}

async function CountedMobileNav({ brand }: { brand: ActiveBrand }) {
  const { unread, needsMe, setup, setupBy } = await readCounts(brand);
  return <MobileNav unread={unread} needsMe={needsMe} setupAttention={setup} setupBy={setupBy} />;
}

function AlertBell({ unread }: { unread: number }) {
  return (
    <Link href="/notifications" className="btn-secondary relative min-h-9 px-2.5" aria-label={`Notifications${unread > 0 ? `, ${unread} unread alert${unread === 1 ? "" : "s"}` : ""}`} title={unread > 0 ? `${unread} alert${unread === 1 ? "" : "s"} need you` : "No alerts"}>
      <Bell className="h-[18px] w-[18px]" />
      {unread > 0 && (
        <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-accent px-1 text-[10px] font-semibold text-accent-text">
          {unread > 99 ? "99+" : unread}
        </span>
      )}
    </Link>
  );
}

async function CountedAlertBell({ brand }: { brand: ActiveBrand }) {
  const { unread } = await readCounts(brand);
  return (
    <>
      <AppBadge count={unread} />
      <AlertBell unread={unread} />
    </>
  );
}

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const [user, brands, cookieStore] = await Promise.all([getUser(), getBrands(), cookies()]);
  const chosen = cookieStore.get(ACTIVE_BRAND_COOKIE)?.value;
  const active = brands.find((b) => b.id === chosen) ?? brands[0];

  // Unread alerts only (something broke, or needs the owner before a
  // deadline): routine activity is kept in Notifications without a count.
  // Read in the background of the page (see readCounts).

  const brandSwitcher =
    brands.length > 0 ? (
      <form action={switchBrand} className="flex items-center gap-2">
        <label htmlFor="brand_id" className="sr-only">Active brand</label>
        <select id="brand_id" name="brand_id" defaultValue={active?.id} className="input h-9 w-auto max-w-44 py-1.5">
          {brands.map((b) => (
            <option key={b.id} value={b.id}>{b.name}</option>
          ))}
        </select>
        <button className="btn-secondary min-h-9 px-3">Switch</button>
      </form>
    ) : null;

  const signOutButton = (
    <form action={signOut}>
      <button className="btn-secondary min-h-9 px-3" title={user.email ?? undefined}>Sign out</button>
    </form>
  );

  // First run: no brand yet. Show a minimal shell around the new-brand form.
  if (!active) {
    return (
      <div className="min-h-screen">
        <header className="flex items-center justify-between border-b border-border bg-surface px-4 py-3">
          <span className="flex items-center gap-2 font-bold">
            <span className="logo h-6" aria-hidden="true" />
            Social Media
          </span>
          {signOutButton}
        </header>
        <main className="mx-auto max-w-2xl px-4 py-8">{children}</main>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen">
      {/* The menu stays in view while a long page scrolls (it scrolls on its own if taller than the screen). */}
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r border-border bg-surface md:flex">
        <Link href="/" className="flex h-14 items-center gap-2 border-b border-border px-5 text-base font-bold">
          <span className="logo h-6" aria-hidden="true" />
          Social Media
        </Link>
        <div className="flex-1 overflow-y-auto p-3">
          <Suspense fallback={<SidebarNav unread={0} needsMe={0} />}>
            <CountedSidebarNav brand={active} />
          </Suspense>
        </div>
        <div className="border-t border-border p-3">
          <Link href="/brands/new" className="btn-secondary w-full justify-start min-h-9 px-3">
            <Plus className="h-4 w-4" /> New brand
          </Link>
          <p className="mt-3 truncate px-1 text-xs text-muted" title={user.email ?? undefined}>{user.email}</p>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-border bg-surface/85 px-4 backdrop-blur">
          <Suspense fallback={<MobileNav unread={0} needsMe={0} />}>
            <CountedMobileNav brand={active} />
          </Suspense>
          {brandSwitcher}
          <div className="ml-auto flex items-center gap-2">
            <Suspense fallback={<AlertBell unread={0} />}>
              <CountedAlertBell brand={active} />
            </Suspense>
            {signOutButton}
          </div>
        </header>
        <BusyIndicator />
        <ActionToaster />
        <main className="flex-1 px-4 py-6 md:px-8">
          <div className="mx-auto max-w-5xl">
            <Suspense fallback={null}>
              <CpuGuardBanner zone={active.timezone || "Asia/Kolkata"} />
            </Suspense>
            {children}
          </div>
        </main>
      </div>
    </div>
  );
}

import Link from "next/link";
import { signOut, switchBrand } from "@/app/actions";
import { getBrands, getUser } from "@/lib/brand";
import { cookies } from "next/headers";
import { ACTIVE_BRAND_COOKIE } from "@/lib/brand";
import { createClient } from "@/lib/supabase/server";

const NAV = [
  { href: "/", label: "Dashboard" },
  { href: "/discovery", label: "Brand Discovery" },
  { href: "/brain", label: "Brand Brain" },
  { href: "/research", label: "Research" },
  { href: "/content", label: "Content" },
  { href: "/ai", label: "AI Gateway" },
  { href: "/notifications", label: "Notifications" },
  { href: "/settings", label: "Settings" },
];

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await getUser();
  const brands = await getBrands();
  const chosen = (await cookies()).get(ACTIVE_BRAND_COOKIE)?.value;
  const active = brands.find((b) => b.id === chosen) ?? brands[0];

  let unread = 0;
  if (active) {
    const supabase = await createClient();
    const { count } = await supabase
      .from("notifications")
      .select("id", { count: "exact", head: true })
      .eq("brand_id", active.id)
      .is("read_at", null);
    unread = count ?? 0;
  }

  return (
    <div className="mx-auto max-w-5xl px-4 pb-16">
      <header className="flex flex-wrap items-center justify-between gap-3 py-4">
        <Link href="/" className="flex items-center gap-2 text-lg font-bold">
          <span className="logo h-7" aria-hidden="true" />
          Creator Engine
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          {brands.length > 0 && (
            <form action={switchBrand} className="flex items-center gap-2">
              <label htmlFor="brand_id" className="sr-only">Active brand</label>
              <select id="brand_id" name="brand_id" defaultValue={active?.id} className="input w-auto">
                {brands.map((b) => (
                  <option key={b.id} value={b.id}>{b.name}</option>
                ))}
              </select>
              <button className="btn-secondary">Switch</button>
            </form>
          )}
          <Link href="/brands/new" className="btn-secondary">New brand</Link>
          <form action={signOut}>
            <button className="btn-secondary" title={user.email ?? undefined}>Sign out</button>
          </form>
        </div>
      </header>
      {active && (
        <nav className="mb-6 flex gap-1 overflow-x-auto border-b border-border" aria-label="Main">
          {NAV.map((item) => (
            <Link key={item.href} href={item.href} className="whitespace-nowrap px-3 py-2 text-sm font-medium text-muted hover:text-text">
              {item.label}
              {item.href === "/notifications" && unread > 0 && (
                <span className="ml-1 rounded-full bg-accent px-1.5 py-0.5 text-xs text-accent-text">{unread}</span>
              )}
            </Link>
          ))}
        </nav>
      )}
      <main>{children}</main>
    </div>
  );
}

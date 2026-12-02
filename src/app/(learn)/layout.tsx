import Link from "@/components/app-link";
import { publicFacts } from "@/lib/public-site";

// The free course pages anyone may open (no sign-in): plain, readable, and
// without the app's own menus.
export default async function LearnLayout({ children }: { children: React.ReactNode }) {
  const { appName, tile } = await publicFacts();
  return (
    <div className="mx-auto flex min-h-screen max-w-3xl flex-col px-4 py-6">
      <header className="mb-8 flex items-center gap-3">
        <span className="flex h-10 w-10 items-center justify-center rounded-full" style={{ backgroundColor: tile }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/api/public/logo" alt="" width={40} height={40} className="h-10 w-10 object-contain" />
        </span>
        <span className="text-lg font-semibold">{appName}</span>
      </header>
      <main className="flex-1">{children}</main>
      <footer className="mt-10 border-t border-border pt-4 text-sm text-muted">
        <Link href="/policy" className="text-accent">
          Privacy policy
        </Link>
      </footer>
    </div>
  );
}

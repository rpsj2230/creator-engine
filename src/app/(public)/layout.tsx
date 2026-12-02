import Link from "@/components/app-link";
import { publicFacts } from "@/lib/public-site";

// Pages anyone can read without signing in: what the app is, its privacy
// policy and its terms. Google's review of an app that connects to YouTube
// needs all three to be public.
export default async function PublicLayout({ children }: { children: React.ReactNode }) {
  const { appName, operator, tile } = await publicFacts();
  return (
    <div className="mx-auto flex min-h-screen max-w-3xl flex-col px-4 py-6">
      <header className="mb-8 flex flex-wrap items-center justify-between gap-3">
        <Link href="/" className="flex items-center gap-3">
          {/* The brand's own logo on its own dark colour, so a light logo shows on a light page. */}
          <span className="flex h-11 w-11 items-center justify-center rounded-full" style={{ backgroundColor: tile }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/api/public/logo" alt="" width={44} height={44} className="h-11 w-11 object-contain" />
          </span>
          <span className="text-lg font-semibold">{appName}</span>
        </Link>
        <Link href="/login" className="btn-secondary">
          Sign in
        </Link>
      </header>
      <main className="flex-1">{children}</main>
      <footer className="mt-10 border-t border-border pt-4 text-sm text-muted">
        <nav aria-label="Legal" className="flex flex-wrap gap-x-4 gap-y-1">
          <Link href="/" className="text-accent">
            About
          </Link>
          <Link href="/policy" className="text-accent">
            Privacy policy
          </Link>
          <Link href="/terms" className="text-accent">
            Terms of use
          </Link>
          <Link href="/data-deletion" className="text-accent">
            Deleting your data
          </Link>
        </nav>
        <p className="mt-2">
          {appName} is run by {operator}.
        </p>
      </footer>
    </div>
  );
}

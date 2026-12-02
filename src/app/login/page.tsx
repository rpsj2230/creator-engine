import type { Metadata } from "next";
import Link from "@/components/app-link";
import { signIn, signUp } from "@/app/actions";
import { Flash, type FlashParams } from "@/components/flash";
import { signUpOpen } from "@/lib/first-run";

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: { searchParams: FlashParams }) {
  const flash = await searchParams;
  const firstRun = await signUpOpen();
  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center px-4 py-10">
      <span className="logo mb-4 h-12 self-start" aria-hidden="true" />
      <h1 className="text-2xl font-bold">Social Media</h1>
      <p className="hint mb-6 mt-1">
        {firstRun ? "No account exists yet. Create the owner account to get started." : "Sign in to manage your brands."}
      </p>
      <Flash {...flash} />
      <form className="card space-y-4">
        <div>
          <label className="label" htmlFor="email">Email</label>
          <input className="input" id="email" name="email" type="email" autoComplete="email" required />
        </div>
        <div>
          <label className="label" htmlFor="password">Password</label>
          <input
            className="input"
            id="password"
            name="password"
            type="password"
            autoComplete="current-password"
            minLength={8}
            required
          />
        </div>
        <div className="flex flex-wrap gap-2">
          <button className="btn" formAction={signIn}>Sign in</button>
          {firstRun && <button className="btn-secondary" formAction={signUp}>Create owner account</button>}
        </div>
      </form>
      <p className="hint mt-4">
        <Link href="/welcome" className="text-accent">
          About this app
        </Link>
        {" · "}
        <Link href="/policy" className="text-accent">
          Privacy policy
        </Link>
        {" · "}
        <Link href="/terms" className="text-accent">
          Terms of use
        </Link>
      </p>
    </main>
  );
}

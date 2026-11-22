import type { Metadata } from "next";
import { headers } from "next/headers";
import { saveAppUrl, updateBrandSettings } from "@/app/settings-actions";
import { Flash, type FlashParams } from "@/components/flash";
import { UseCurrentAddress } from "@/components/use-current-address";
import { getActiveBrand, getBrands } from "@/lib/brand";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage({ searchParams }: { searchParams: FlashParams }) {
  const flash = await searchParams;
  const brands = await getBrands();
  const active = await getActiveBrand();
  const isOwner = brands.some((b) => b.role === "owner");
  const supabase = await createClient();
  const { data, error } = await supabase.from("app_settings").select("app_url").maybeSingle();
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "";
  const here = host ? `https://${host}` : "";
  const saved = data?.app_url ?? null;

  return (
    <div className="max-w-3xl">
      <h1 className="mb-4 text-2xl font-bold">Settings</h1>
      <Flash {...flash} />
      <section className="card mb-6">
        <h2 className="mb-3 text-lg font-semibold">Brand: {active.name}</h2>
        <form action={updateBrandSettings} className="space-y-4">
          <fieldset disabled={active.role !== "owner"} className="space-y-4">
            <div>
              <label className="label" htmlFor="brand_name">Name</label>
              <input className="input" id="brand_name" name="name" defaultValue={active.name} required minLength={2} maxLength={80} />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="label" htmlFor="primary_language">Primary language</label>
                <select className="input" id="primary_language" name="primary_language" defaultValue={active.primary_language}>
                  {["English", "Hindi", "Hinglish"].map((l) => (
                    <option key={l} value={l}>{l}</option>
                  ))}
                </select>
                <p className="hint mt-1">New posts default to this language, and the Hindi voice is used when it is Hindi.</p>
              </div>
              <div>
                <label className="label" htmlFor="timezone">Time zone</label>
                <input className="input" id="timezone" name="timezone" defaultValue={active.timezone} maxLength={64} />
              </div>
            </div>
            <fieldset>
              <legend className="label">Languages used</legend>
              <div className="flex flex-wrap gap-4">
                {["English", "Hindi", "Hinglish"].map((l) => (
                  <label key={l} className="flex items-center gap-2 text-sm">
                    <input type="checkbox" name="languages" value={l} defaultChecked={active.languages.includes(l)} /> {l}
                  </label>
                ))}
              </div>
            </fieldset>
            {active.role === "owner" && <button className="btn">Save brand settings</button>}
          </fieldset>
        </form>
      </section>
      <section className="card">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">This app&apos;s web address</h2>
          <span className="badge">{saved ? "Set" : "Not set"}</span>
        </div>
        <p className="hint">
          One place for the address. Anything that needs a full link outside your browser uses it: scheduled jobs, links
          in emails, and sign-in callbacks for connected platforms. Pages and sign-in follow whichever address you open
          the app on, so they need nothing.
        </p>
        {error ? (
          <p role="alert" className="mt-3 rounded-lg border border-warn px-4 py-3 text-sm">
            This setting needs a database update that has not been applied yet (migration 0006). Nothing else is affected.
          </p>
        ) : (
          <>
            <p className="mt-2 text-sm">
              Now: <span className="font-semibold">{saved ?? "not set"}</span>
              {saved && here && saved !== here && <span className="text-warn"> · you are on {here}</span>}
            </p>
            <form action={saveAppUrl} className="mt-4 space-y-3">
              <div>
                <label className="label" htmlFor="app_url">New address</label>
                <input className="input" id="app_url" name="app_url" defaultValue={saved ?? here} placeholder="https://app.example.com" required disabled={!isOwner} />
                <p className="hint mt-1">Saved only once the app answers there, so a mistake cannot break jobs or links.</p>
              </div>
              {isOwner ? (
                <div className="flex flex-wrap gap-2">
                  <UseCurrentAddress inputId="app_url" />
                  <button className="btn">Save the address</button>
                </div>
              ) : (
                <p className="hint">Only a brand owner can change this.</p>
              )}
            </form>
          </>
        )}
        <details className="mt-6" open>
          <summary className="cursor-pointer font-semibold">Moving to a new domain: the steps outside the app</summary>
          <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm">
            <li>
              <span className="font-semibold">Vercel</span> → Project → Settings → Domains: add the new domain and wait for
              <em> Valid Configuration</em>. If Vercel hosts the DNS, the records are created for you; otherwise add the
              record Vercel shows where you bought the domain. Set the old domain to redirect to the new one for a few
              weeks.
            </li>
            <li>
              <span className="font-semibold">Supabase</span> → Authentication → URL Configuration: set the Site URL to
              the new address and add <code>{`${here || "https://your-domain"}/**`}</code> to the Redirect URLs, so
              confirmation and password-reset emails work there.
            </li>
            <li>
              <span className="font-semibold">Here:</span> open the app at the new address, press &quot;Use the address I am
              on&quot;, then Save. Nothing in GitHub or in the code needs to change.
            </li>
          </ol>
        </details>
      </section>
    </div>
  );
}

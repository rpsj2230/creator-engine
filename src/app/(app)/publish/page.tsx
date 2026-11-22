import type { Metadata } from "next";
import { Flash, type FlashParams } from "@/components/flash";
import { getActiveBrand } from "@/lib/brand";
import { createClient } from "@/lib/supabase/server";
import { googleConfigured, metaConfigured } from "@/lib/social/oauth";
import { PLATFORM_LABEL, type SocialPlatform } from "@/lib/social/core";
import { disconnectSocial } from "@/app/publish-actions";
import { tableReady } from "@/lib/guard";

export const metadata: Metadata = { title: "Publishing" };

export default async function PublishPage({ searchParams }: { searchParams: FlashParams }) {
  const flash = await searchParams;
  const brand = await getActiveBrand();
  const supabase = await createClient();
  const isOwner = brand.role === "owner";

  const ready = await tableReady(supabase, "social_connections");
  const connected = new Map<string, { account_name: string | null }>();
  if (ready) {
    const { data } = await supabase.from("social_connections").select("platform, account_name, enabled").eq("brand_id", brand.id);
    for (const c of data ?? []) if (c.enabled) connected.set(c.platform, { account_name: c.account_name });
  }

  const rows: { platform: SocialPlatform; kind: "youtube" | "meta"; configured: boolean; note?: string }[] = [
    { platform: "youtube", kind: "youtube", configured: googleConfigured() },
    { platform: "facebook", kind: "meta", configured: metaConfigured() },
    { platform: "instagram", kind: "meta", configured: metaConfigured(), note: "Connected together with the Facebook Page." },
  ];

  return (
    <div>
      <h1 className="mb-1 text-2xl font-bold">Publishing</h1>
      <p className="hint mb-4">Connect accounts to auto-publish approved posts on their scheduled date. You can always use the $0 path instead — download each post&apos;s kit and post by hand.</p>
      <Flash {...flash} />

      {!ready && (
        <p className="hint mb-4 rounded-lg border border-border bg-bg/40 p-3">
          Auto-publishing is available once migration <code>0020_social_publishing</code> has been applied.
        </p>
      )}

      <ul className="space-y-3">
        {rows.map((row) => {
          const conn = connected.get(row.platform);
          return (
            <li key={row.platform} className="card flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <span className="font-semibold">{PLATFORM_LABEL[row.platform]}</span>
                {conn ? (
                  <span className="badge ml-2">Connected{conn.account_name ? `: ${conn.account_name}` : ""}</span>
                ) : (
                  <span className="badge ml-2">Not connected</span>
                )}
                <span className="hint mt-1 block">
                  {!row.configured
                    ? row.kind === "youtube"
                      ? "Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in Vercel (with the YouTube Data API enabled)."
                      : "Add META_APP_ID and META_APP_SECRET in Vercel."
                    : (row.note ?? "Ready to connect.")}
                </span>
              </div>
              {isOwner && (
                <div className="flex items-center gap-2">
                  {conn ? (
                    <form action={disconnectSocial}>
                      <input type="hidden" name="platform" value={row.platform} />
                      <button className="btn-secondary min-h-9 px-3 text-danger">Disconnect</button>
                    </form>
                  ) : (
                    row.configured &&
                    ready &&
                    row.platform !== "instagram" && (
                      <a href={`/api/social/${row.kind}/connect`} className="btn-secondary min-h-9 px-3">
                        Connect {row.kind === "meta" ? "Facebook + Instagram" : "YouTube"}
                      </a>
                    )
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>

      <div className="card mt-4 text-sm">
        <p className="mb-1 font-semibold">Notes</p>
        <ul className="hint list-disc space-y-1 pl-5">
          <li>Facebook and Instagram are connected together through one Meta login; Instagram must be a Business/Creator account linked to the Page.</li>
          <li>Meta requires App Review of the publishing permissions before it works in production; YouTube forces API uploads to private until Google audits the project.</li>
          <li><strong>X (Twitter)</strong> is not offered — its posting API requires a paid tier. <strong>WhatsApp</strong> posts via Meta&apos;s cross-posting from Facebook/Instagram.</li>
        </ul>
      </div>
    </div>
  );
}

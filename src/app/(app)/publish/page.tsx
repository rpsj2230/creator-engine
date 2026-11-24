import type { Metadata } from "next";
import { headers } from "next/headers";
import { Flash, type FlashParams } from "@/components/flash";
import { getActiveBrand } from "@/lib/brand";
import { createClient } from "@/lib/supabase/server";
import { googleConfigured, metaConfigured } from "@/lib/social/oauth";
import { disconnectSocial } from "@/app/publish-actions";
import { tableReady } from "@/lib/guard";

export const metadata: Metadata = { title: "Channels" };

type Channel = {
  key: "youtube" | "meta";
  title: string;
  platforms: ("youtube" | "facebook" | "instagram")[];
  posts: string;
  configured: boolean;
  connectLabel: string;
  // What has to be done once, outside the app, before the Connect button can work.
  setup: { minutes: string; steps: string[]; variables: string[] };
  note?: string;
};

// Where approved posts go out. Each channel shows whether it is connected, a
// button to connect it, and, when the one-time keys are missing, the exact
// steps to get them with this app's own address already filled in.
export default async function ChannelsPage({ searchParams }: { searchParams: FlashParams }) {
  const flash = await searchParams;
  const brand = await getActiveBrand();
  const supabase = await createClient();
  const isOwner = brand.role === "owner";

  const ready = await tableReady(supabase, "social_connections");
  const connected = new Map<string, string | null>();
  if (ready) {
    const { data } = await supabase.from("social_connections").select("platform, account_name, enabled").eq("brand_id", brand.id);
    for (const c of data ?? []) if (c.enabled) connected.set(c.platform, c.account_name);
  }

  // The address the outside services must send people back to.
  const { data: settings } = await supabase.from("app_settings").select("app_url").maybeSingle();
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "";
  const base = (settings?.app_url as string | null) ?? (host ? `https://${host}` : "");

  const channels: Channel[] = [
    {
      key: "youtube",
      title: "YouTube",
      platforms: ["youtube"],
      posts: "Short videos are uploaded as Shorts, with the caption as the description and your hashtags.",
      configured: googleConfigured(),
      connectLabel: "Connect YouTube",
      setup: {
        minutes: "about 10 minutes, once",
        steps: [
          "Open console.cloud.google.com, create a project, then APIs & Services → Library → enable “YouTube Data API v3”.",
          "APIs & Services → OAuth consent screen (it opens “Google Auth Platform”) → External → fill in the app name and your email.",
          "On the same screen open Audience and press “Publish app”, so the status reads “In production”. Google's review is not needed for your own channel. (If you would rather stay in “Testing”, add the Google account that owns the channel under Audience → Test users instead; the connection then ends every 7 days and has to be made again.)",
          `Credentials → Create credentials → OAuth client ID → Web application → Authorised redirect URI: ${base}/api/social/youtube/callback`,
          "Copy the Client ID and Client secret into Vercel → project → Settings → Environment Variables, then redeploy.",
        ],
        variables: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"],
      },
      note: "If Google says “Access blocked: … has not completed the Google verification process”, the project is still in “Testing” and your Google account is not on its list of test users: in Google Cloud open Google Auth Platform → Audience and press “Publish app” (or add your account under Test users), then press Connect again. On the next screen, “Google hasn’t verified this app”, choose Advanced → Go to the app → Allow. Videos are uploaded as public; check your first upload on YouTube.",
    },
    {
      key: "meta",
      title: "Facebook and Instagram",
      platforms: ["facebook", "instagram"],
      posts: "Videos go out as Reels; a carousel goes out as its slide images (up to 10 on Instagram). Both are connected with one Facebook sign-in.",
      configured: metaConfigured(),
      connectLabel: "Connect Facebook + Instagram",
      setup: {
        minutes: "about 15 minutes, once",
        steps: [
          "Your Instagram must be a Business or Creator account linked to a Facebook Page (Instagram app → Settings → Account type). Facebook can post to Pages only, not personal profiles.",
          "Open developers.facebook.com → My Apps → Create App → type Business.",
          `Add the product “Facebook Login” → Settings → Valid OAuth Redirect URIs: ${base}/api/social/meta/callback`,
          "App settings → Basic → copy the App ID and App secret into Vercel → project → Settings → Environment Variables, then redeploy.",
          "For posts to be visible to everyone, switch the Meta app to Live. If Meta asks, request the permissions pages_manage_posts and instagram_content_publish under App Review.",
        ],
        variables: ["META_APP_ID", "META_APP_SECRET"],
      },
    },
  ];

  const anyConnected = connected.size > 0;

  return (
    <div className="max-w-3xl">
      <h1 className="mb-1 text-2xl font-bold">Channels</h1>
      <p className="hint mb-4">
        Connect the accounts your posts go out to. Once a channel is connected, an approved post is published there by itself at its
        time. Without a connected channel nothing is lost: open the post and press “Download kit” to post it yourself.
      </p>
      <Flash {...flash} />

      {!ready && (
        <p role="alert" className="mb-4 rounded-lg border border-warn px-4 py-3 text-sm">
          Connecting channels needs a database update: run migration <code>0020_social_publishing.sql</code> in Supabase.
        </p>
      )}

      <ul className="space-y-4">
        {channels.map((channel) => {
          const accounts = channel.platforms.filter((p) => connected.has(p));
          const isConnected = accounts.length > 0;
          return (
            <li key={channel.key} className="card space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="text-lg font-semibold">{channel.title}</h2>
                  <p className="hint mt-1">{channel.posts}</p>
                </div>
                <span className={`badge ${isConnected ? "border-accent text-accent" : channel.configured ? "border-warn text-warn" : ""}`}>
                  {isConnected ? "Connected" : channel.configured ? "Ready to connect" : "Needs a one-time setup"}
                </span>
              </div>

              {isConnected && (
                <ul className="space-y-2">
                  {accounts.map((platform) => (
                    <li key={platform} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 text-sm">
                      <span>
                        <span className="font-medium capitalize">{platform}</span>
                        {connected.get(platform) ? `: ${connected.get(platform)}` : ""}
                      </span>
                      {isOwner && (
                        <form action={disconnectSocial}>
                          <input type="hidden" name="platform" value={platform} />
                          <button className="text-sm font-medium text-danger">Disconnect</button>
                        </form>
                      )}
                    </li>
                  ))}
                </ul>
              )}

              {!isConnected && channel.configured && ready && isOwner && (
                <div>
                  <a href={`/api/social/${channel.key}/connect`} className="btn">
                    {channel.connectLabel}
                  </a>
                  <p className="hint mt-2">You are taken to {channel.key === "youtube" ? "Google" : "Facebook"} to sign in and choose the account, then brought back here.</p>
                </div>
              )}
              {!isConnected && channel.configured && !isOwner && <p className="hint">Only the brand owner can connect a channel.</p>}

              {!channel.configured && (
                <details className="rounded-lg border border-border px-3 py-2" open={!anyConnected && channel.key === "youtube"}>
                  <summary className="cursor-pointer text-sm font-medium text-accent">How to set this up ({channel.setup.minutes})</summary>
                  <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-sm">
                    {channel.setup.steps.map((step) => (
                      <li key={step} className="break-words">{step}</li>
                    ))}
                  </ol>
                  <p className="hint mt-2">
                    The two values are saved in Vercel under the names {channel.setup.variables.map((v) => <code key={v} className="mx-0.5">{v}</code>)}. After
                    the redeploy, a “{channel.connectLabel}” button appears here.
                  </p>
                </details>
              )}
              {channel.note && <p className="hint">{channel.note}</p>}
            </li>
          );
        })}
      </ul>

      <div className="card mt-4 text-sm">
        <p className="mb-1 font-semibold">Good to know</p>
        <ul className="hint list-disc space-y-1 pl-5">
          <li>A post goes to a channel only after you approve it and give it a time on its own page.</li>
          <li>X (Twitter) is not offered, because posting there needs a paid plan. For WhatsApp, use Meta&apos;s own cross-posting from Facebook or Instagram.</li>
          <li>To post anywhere else, open the post and press “Download kit”: it holds the video or slide images, the caption and the hashtags.</li>
        </ul>
      </div>
    </div>
  );
}

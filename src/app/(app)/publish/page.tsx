import type { Metadata } from "next";
import { headers } from "next/headers";
import { Flash, type FlashParams } from "@/components/flash";
import { getActiveBrand } from "@/lib/brand";
import { createClient } from "@/lib/supabase/server";
import { googleConfigured, instagramConfigured, KIND_SITE, linkedinConfigured, metaConfigured } from "@/lib/social/oauth";
import { PLATFORM_LABEL, isSocialPlatform } from "@/lib/social/core";
import { linkedinAccepted } from "@/lib/migration-probe";
import { atBoth } from "@/lib/app-addresses";
import { readAppAddresses } from "@/lib/app-addresses-server";
import { readAttempts } from "@/lib/social/attempts";
import { attemptNotice, type ConnectAttempt } from "@/lib/social/attempts-core";
import { formatWhen } from "@/lib/social/health-core";
import { disconnectSocial, findInstagramAction, testConnectionAction } from "@/app/publish-actions";
import { tableReady } from "@/lib/guard";
import { readHealth } from "@/lib/social/health";
import { connectionNotice, type ConnectionNotice } from "@/lib/social/health-core";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";

export const metadata: Metadata = { title: "Channels" };

type Channel = {
  key: "youtube" | "meta" | "linkedin" | "instagram";
  title: string;
  platforms: ("youtube" | "facebook" | "instagram" | "linkedin")[];
  posts: string;
  configured: boolean;
  connectLabel: string;
  // What has to be done once, outside the app, before the Connect button can work.
  setup: { minutes: string; steps: string[]; variables: string[] };
  note?: string;
  // Optional steps for taking the Google project out of "Testing".
  leaving?: string[];
  // A database update this channel needs before it can be connected.
  needsUpdate?: string;
  // Another way to set it up, shown folded under the main steps.
  alternative?: { title: string; steps: string[]; variables: string[] };
};

// Where approved posts go out. Each channel shows whether it is connected, a
// button to connect it, and, when the one-time keys are missing, the exact
// steps to get them with this app's own address already filled in.
export default async function ChannelsPage({ searchParams }: { searchParams: FlashParams }) {
  const flash = await searchParams;
  const brand = await getActiveBrand();
  const supabase = await createClient();
  const isOwner = brand.role === "owner";

  // The reads below do not depend on one another, so they run together.
  const admin = adminConfigured() ? createAdminClient() : null;
  const [ready, connectionsR, settingsR, addressesRead, attemptsRead, linkedinRead] = await Promise.all([
    tableReady(supabase, "social_connections"),
    supabase.from("social_connections").select("id, platform, account_name, enabled").eq("brand_id", brand.id),
    supabase.from("app_settings").select("app_url").maybeSingle(),
    admin ? readAppAddresses(admin) : Promise.resolve(null),
    admin ? readAttempts(admin, brand.id) : Promise.resolve(new Map<string, ConnectAttempt>()),
    admin ? linkedinAccepted(admin) : Promise.resolve(true),
  ]);
  const connected = new Map<string, string | null>();
  // For each connected channel: whether the service has set an end date for
  // the sign-in (Google in "Testing", LinkedIn always), or has ended it.
  const notices = new Map<string, ConnectionNotice>();
  let attempts = new Map<string, ConnectAttempt>();
  let linkedinReady = true;
  if (ready) {
    const rows = (connectionsR.data ?? []).filter((c) => c.enabled);
    for (const c of rows) connected.set(c.platform, c.account_name);
    if (admin) {
      const health = await readHealth(admin, rows.map((c) => c.id as string));
      for (const c of rows) if (isSocialPlatform(c.platform)) notices.set(c.platform, connectionNotice(health.get(c.id as string) ?? null, new Date(), brand.timezone, c.platform));
      if (!connected.has("linkedin")) linkedinReady = linkedinRead;
      attempts = attemptsRead;
    }
  }
  const noticeFor = (channel: Channel): { platform: string; notice: ConnectionNotice } | null => {
    for (const platform of channel.platforms) {
      const notice = notices.get(platform);
      if (notice?.text) return { platform, notice };
    }
    return null;
  };

  // The address the outside services must send people back to.
  const settings = settingsR.data;
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "";
  const base = (settings?.app_url as string | null) ?? (host ? `https://${host}` : "");
  // Return addresses go in for both the main and the backup address, so
  // connecting works on either.
  const addresses = addressesRead ?? { main: base || null, backup: null };
  const both = (path: string) => atBoth(addresses.main || addresses.backup ? addresses : { main: base, backup: null }, path, base);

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
          "On the same screen open Audience → Test users → Add users, and add the Google account that owns the channel. The project stays in “Testing”, which needs no review by Google.",
          `Credentials → Create credentials → OAuth client ID → Web application → Authorised redirect URI: ${both("/api/social/youtube/callback")}`,
          "Copy the Client ID and Client secret into Vercel → project → Settings → Environment Variables, then redeploy.",
        ],
        variables: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"],
      },
      note: "If Google says “Access blocked: … has not completed the Google verification process”, your Google account is not on the project's list of test users: add it under Google Auth Platform → Audience → Test users, then press Connect again. On the screen “Google hasn’t verified this app”, choose Continue. While the project is in “Testing”, Google ends the sign-in 7 days after it is made: this page shows the date, you are reminded the day before, and “Connect again” renews it in a few seconds. Videos are uploaded as public; check your first upload on YouTube.",
      leaving: [
        "Leaving “Testing” ends the weekly sign-in, but Google first checks the app's name, logo, home page, privacy policy and that the address is yours. The app provides the pages; these steps are yours.",
        "Settings → Public pages: enter a contact email (it is shown in the privacy policy), and note the name shown there.",
        "Google Search Console (search.google.com/search-console), signed in with the same Google account that owns the Cloud project → Add property → URL prefix → this app's address → method “HTML tag” → copy the line → paste it in Settings → Public pages → Save → back in Search Console press Verify.",
        `Google Cloud → Google Auth Platform → Branding: App name exactly as on the public pages; logo: your own brand's square logo, 120 by 120 pixels (the Brand Kit has one); Application home page: ${base}; Privacy policy: ${base}/policy; Terms of service: ${base}/terms; Authorised domain: ${base.replace(/^https?:\/\//, "")}. Save.`,
        "Wait a day after Search Console verified the address, then in Branding choose “I have fixed the issues” → Proceed. When the branding is accepted, Audience → Publish app.",
        "If Google does not accept the address as yours, prove it with your own domain in Search Console (Settings → This app's web address lists both addresses). Staying in “Testing” with the weekly “Connect again” then remains the free way.",
      ],
    },
    {
      key: "instagram",
      title: "Instagram",
      platforms: ["instagram"],
      posts: instagramConfigured()
        ? "Videos go out as Reels; a carousel goes out as its slide images (up to 10). Connected with Instagram's own login."
        : "Videos go out as Reels; a carousel goes out as its slide images (up to 10). Instagram is connected through your Facebook Page: link your Instagram account to the Page, then “Connect Facebook + Instagram” on the Facebook card below connects both at once.",
      configured: instagramConfigured(),
      connectLabel: "Connect Instagram",
      setup: {
        minutes: "about 5 minutes, once, after the Facebook steps",
        steps: [
          "Everything is set up in the same Meta app at developers.facebook.com, and you sign in with Facebook: there is no separate Instagram site to log in to.",
          "Your Instagram must be a professional account, Creator or Business, both free (Instagram → Settings → Account type and tools → Switch to professional account).",
          "Link it to your Facebook Page: on Facebook open your Page → Settings → Linked accounts → Instagram → Connect account, and sign in to Instagram there.",
          "In the Meta app: Use cases → “Manage messaging & content on Instagram” → Customise → “API setup with Facebook login” → Permissions: add instagram_basic and instagram_content_publish.",
          "On this page, in the Facebook card below, press “Connect Facebook + Instagram”. On Facebook's screens, choose your Page and your Instagram account (Facebook asks for each), then Save. Both then show here as connected.",
        ],
        variables: [],
      },
      alternative: {
        title: "Only if your Meta app also offers “API setup with Instagram login”: Instagram's own login, with no Facebook Page",
        steps: [
          "Use cases → “Manage messaging & content on Instagram” → Customise → “API setup with Instagram login” → add instagram_business_basic and instagram_business_content_publish.",
          `“Set up Instagram business login” → Business login settings → OAuth redirect URIs: ${both("/api/social/instagram/callback")} → Save.`,
          "In the same settings, copy the “Instagram app ID” and “Instagram app secret” into Vercel → project → Settings → Environment Variables, then redeploy. A “Connect Instagram” button then appears on this card, and the app renews Instagram's access by itself.",
          "Meta's “Unified Login” setup is meant for businesses serving clients and needs a business portfolio, so it is not used here.",
        ],
        variables: ["INSTAGRAM_APP_ID", "INSTAGRAM_APP_SECRET"],
      },
      note: "Instagram is listed here as connected once it is; its Disconnect button is then on this card.",
    },
    {
      key: "meta",
      title: "Facebook Page",
      platforms: ["facebook"],
      posts: instagramConfigured()
        ? "Videos go out as Page videos; a carousel goes out as one post of its slide images."
        : "Videos go out as Page videos; a carousel goes out as one post of its slide images. This sign-in also connects the Instagram account linked to your Page, when you tick it on Facebook's screens.",
      configured: metaConfigured(),
      connectLabel: instagramConfigured() ? "Connect Facebook Page" : "Connect Facebook + Instagram",
      setup: {
        minutes: "about 20 minutes, once",
        steps: [
          "You do not need a registered business. Meta's “Business verification” and “App Review” are needed only when people other than you use the app. You are its admin and it posts only to your own Page, so neither applies.",
          "Facebook can post to a Page, not to a personal profile. If you have no Page, create one free (Facebook → Pages → Create new Page).",
          "developers.facebook.com → My Apps → Create app. App details: a name and your email. Use cases: choose “Manage everything on your Page” (and “Manage messaging & content on Instagram” for Instagram). Business: “I don't want to connect a business portfolio yet”. Requirements: press Next (that screen lists what other people's use would need). Overview → Go to dashboard.",
          "Use cases → “Manage everything on your Page” → Customise → add the permissions pages_manage_posts and pages_read_engagement (pages_show_list and business_management are already there). Each permission the app asks for must be added here, or Facebook shows “Invalid Scopes”.",
          `Facebook Login for Business → Settings → Valid OAuth Redirect URIs: ${both("/api/social/meta/callback")} → Save.`,
          `App settings → Basic: App icon (Brand Kit → Channel covers → “App icon for Meta”, 1024 × 1024); Privacy Policy URL ${base}/policy; Terms of Service URL ${base}/terms; User data deletion → Data deletion instructions URL ${base}/data-deletion; a category; your contact email. Save.`,
          "On the same page copy the App ID and App secret into Vercel → project → Settings → Environment Variables, then redeploy.",
          "Publish → Go live. While the app is in Development mode, Meta shows the posts it makes only to you and other people with a role on the app; after Go live, everyone sees them. Meta's own guide says an app used only by people with a role on it needs no review.",
        ],
        variables: ["META_APP_ID", "META_APP_SECRET"],
      },
      note: "If Facebook shows “Invalid Scopes”, a permission from step 4 has not been added to the app's use cases. If the sign-in shows no Page, choose your Page on Facebook's “Choose the Pages” screen. Facebook's access does not run out on its own; if you remove the app in Facebook's settings or change your password, this page and the System check say so, and “Connect again” restores it.",
    },
    {
      key: "linkedin",
      title: "LinkedIn",
      platforms: ["linkedin"],
      posts: "Videos go out as a video post on your own LinkedIn profile, and a carousel as one post of its slide images (2 to 20). A LinkedIn Company Page is not offered: LinkedIn opens posting to Pages only to registered organisations after a review.",
      configured: linkedinConfigured(),
      connectLabel: "Connect LinkedIn",
      setup: {
        minutes: "about 10 minutes, once",
        steps: [
          "You do not need a business. LinkedIn's “Share on LinkedIn” permission, which posts on your own profile, is open to every developer without review.",
          "Open linkedin.com/developers → Create app. Give it a name, your logo (Brand Kit → Channel covers → Profile picture) and the privacy policy address " + base + "/policy. If the form asks for a LinkedIn Page, choose yours, or create a free Page from the link the form gives.",
          "In the app → Products: request “Share on LinkedIn” and “Sign In with LinkedIn using OpenID Connect”. Both are self-serve.",
          `Auth → OAuth 2.0 settings → Authorized redirect URLs for your app → add ${both("/api/social/linkedin/callback")} → Update.`,
          "Auth → copy the Client ID and the Primary Client Secret into Vercel → project → Settings → Environment Variables, then redeploy.",
        ],
        variables: ["LINKEDIN_CLIENT_ID", "LINKEDIN_CLIENT_SECRET"],
      },
      note: "LinkedIn ends every sign-in 60 days after it is made (it gives ordinary apps no way to renew it). This page shows the date, you are reminded the day before, and “Connect again” starts a fresh 60 days. LinkedIn allows about 150 posting calls a day per member, far more than a daily post needs.",
      needsUpdate: linkedinReady ? undefined : "0029_linkedin.sql",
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

              {isConnected && noticeFor(channel) && (() => {
                const { notice } = noticeFor(channel)!;
                return (
                  <div className={`rounded-lg border px-3 py-2 text-sm ${notice.tone === "ok" ? "border-border" : notice.tone === "soon" ? "border-warn" : "border-danger text-danger"}`}>
                    <p>{notice.text}</p>
                    {isOwner && (
                      <a href={`/api/social/${channel.key === "instagram" && !instagramConfigured() ? "meta" : channel.key}/connect`} className={`${notice.tone === "ok" ? "btn-secondary" : "btn"} mt-2 inline-flex`}>
                        Connect again
                      </a>
                    )}
                    {channel.key === "youtube" && (
                      <p className="hint mt-2">
                        To stop these weekly sign-ins, the Google project has to leave “Testing”. Google then reviews the app&apos;s home page,
                        privacy policy and logo; the steps are in Settings → Public pages and under “Leaving Testing” below.
                      </p>
                    )}
                  </div>
                );
              })()}
              {isConnected && (
                <ul className="space-y-2">
                  {accounts.map((platform) => (
                    <li key={platform} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 text-sm">
                      <span>
                        <span className="font-medium">{isSocialPlatform(platform) ? PLATFORM_LABEL[platform] : platform}</span>
                        {connected.get(platform) ? `: ${connected.get(platform)}` : ""}
                      </span>
                      {isOwner && (
                        <span className="flex items-center gap-3">
                          <form action={testConnectionAction}>
                            <input type="hidden" name="platform" value={platform} />
                            <button className="btn-secondary min-h-8 px-3 text-xs" title="Asks the service whether this account works and may publish. Nothing is posted.">
                              Test
                            </button>
                          </form>
                          <form action={disconnectSocial}>
                            <input type="hidden" name="platform" value={platform} />
                            <button className="text-sm font-medium text-danger">Disconnect</button>
                          </form>
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              )}

              {(() => {
                const lastTry = attemptNotice(attempts.get(channel.key), isConnected, new Date(), (iso) => formatWhen(iso, brand.timezone));
                return lastTry ? (
                  <p role="alert" className={`rounded-lg border px-3 py-2 text-sm ${lastTry.tone === "failed" ? "border-danger text-danger" : "border-warn"}`}>
                    {lastTry.text}
                  </p>
                ) : null;
              })()}
              {!isConnected && channel.key === "instagram" && connected.has("facebook") && !instagramConfigured() && (
                <div className="rounded-lg border border-warn px-3 py-2 text-sm">
                  <p>
                    Your Facebook Page is connected, but no Instagram account came with it. Either your Instagram account is not linked to
                    the Page yet, or it was not ticked on Facebook&apos;s “choose Instagram accounts” screen.
                  </p>
                  {isOwner && (
                    <form action={findInstagramAction} className="mt-2">
                      <button className="btn min-h-9 px-3">Find my Instagram account</button>
                    </form>
                  )}
                  <p className="hint mt-2">
                    It looks again through your Page, with no new sign-in. If it finds nothing: link Instagram to the Page (Facebook → your
                    Page → Settings → Linked accounts → Instagram), then press “Connect again” on the Facebook card and tick your Instagram
                    account.
                  </p>
                </div>
              )}
              {!isConnected && channel.needsUpdate && (
                <p role="alert" className="rounded-lg border border-warn px-3 py-2 text-sm">
                  {channel.title} needs a one-time database update first: in Supabase → SQL Editor, paste and run{" "}
                  <code>supabase/migrations/{channel.needsUpdate}</code>. The button below then works.
                </p>
              )}
              {isConnected && channel.key === "meta" && !noticeFor(channel) && isOwner && (
                <p className="hint">
                  To add or change the Instagram account or Page:{" "}
                  <a href="/api/social/meta/connect" className="font-medium text-accent">
                    Connect again
                  </a>
                  .
                </p>
              )}
              {!isConnected && channel.configured && ready && isOwner && (
                <div>
                  <a href={`/api/social/${channel.key}/connect`} className="btn">
                    {channel.connectLabel}
                  </a>
                  <p className="hint mt-2">You are taken to {KIND_SITE[channel.key]} to sign in and choose the account, then brought back here.</p>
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
                  {channel.setup.variables.length > 0 && (
                    <p className="hint mt-2">
                      The two values are saved in Vercel under the names {channel.setup.variables.map((v) => <code key={v} className="mx-0.5">{v}</code>)}. After
                      the redeploy, a “{channel.connectLabel}” button appears here.
                    </p>
                  )}
                  {channel.alternative && (
                    <details className="mt-3 rounded-lg border border-border px-3 py-2">
                      <summary className="cursor-pointer text-sm font-medium text-accent">{channel.alternative.title}</summary>
                      <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-sm">
                        {channel.alternative.steps.map((step) => (
                          <li key={step} className="break-words">{step}</li>
                        ))}
                      </ol>
                      <p className="hint mt-2">
                        The two values are saved in Vercel under the names {channel.alternative.variables.map((v) => <code key={v} className="mx-0.5">{v}</code>)}.
                      </p>
                    </details>
                  )}
                </details>
              )}
              {channel.note && <p className="hint">{channel.note}</p>}
              {channel.leaving && (
                <details>
                  <summary className="cursor-pointer text-sm font-medium text-accent">Leaving “Testing” (optional): what Google asks for</summary>
                  <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-sm">
                    {channel.leaving.map((step, index) => (
                      <li key={index} className={index === 0 || index === channel.leaving!.length - 1 ? "list-none -ml-5 text-muted" : ""}>
                        {step}
                      </li>
                    ))}
                  </ol>
                </details>
              )}
            </li>
          );
        })}
      </ul>

      <div className="card mt-4 text-sm">
        <p className="mb-1 font-semibold">Good to know</p>
        <ul className="hint list-disc space-y-1 pl-5">
          <li>A post goes to a channel only after you approve it and give it a time on its own page.</li>
          <li>Each post&apos;s page lists every channel it was sent to, with the time it went out and a link to the live post; the Posts list shows a badge such as “On 3 of 4”.</li>
          <li>X (Twitter) is not offered, because posting there needs a paid plan. For WhatsApp, use Meta&apos;s own cross-posting from Facebook or Instagram.</li>
          <li>To post anywhere else, open the post and press “Download kit”: it holds the video or slide images, the caption and the hashtags.</li>
        </ul>
      </div>
    </div>
  );
}

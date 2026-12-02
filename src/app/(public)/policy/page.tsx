import type { Metadata } from "next";
import Link from "@/components/app-link";
import { headers } from "next/headers";
import type { ReactNode } from "react";
import { publicFacts } from "@/lib/public-site";
import { POLICY_UPDATED } from "@/lib/public-site-core";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const { appName } = await publicFacts();
  return { title: { absolute: `Privacy policy · ${appName}` }, description: `How ${appName} collects, uses, stores and shares information, including information from a connected Google (YouTube) account.` };
}

function Part({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} className="scroll-mt-4">
      <h2 className="mb-2 mt-8 text-xl font-semibold">{title}</h2>
      <div className="space-y-3 text-sm leading-6">{children}</div>
    </section>
  );
}

const A = ({ href, children }: { href: string; children: ReactNode }) => (
  <a href={href} className="text-accent underline-offset-2 hover:underline">
    {children}
  </a>
);

// The privacy policy. It describes what this app actually does with
// information: every statement here is backed by how the code behaves, and the
// two must be changed together.
export default async function PolicyPage() {
  const { appName, operator, site } = await publicFacts();
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "";
  const address = host ? `https://${host}` : "this address";
  const contact = site.contactEmail ? (
    <A href={`mailto:${site.contactEmail}`}>{site.contactEmail}</A>
  ) : (
    <>the email address shown as the developer contact on Google&apos;s sign-in screen for this app</>
  );

  return (
    <article>
      <h1 className="text-3xl font-bold">Privacy policy</h1>
      <p className="hint mt-2">Last updated: {POLICY_UPDATED}</p>

      <div className="mt-4 space-y-3 text-sm leading-6">
        <p>
          {appName} (“the app”) is a private content studio run by {operator} at {address}. It is used by the owner and the people the
          owner invites to plan, write, produce and publish social media posts for the owner&apos;s own brand. It is not offered to the
          public and has no public sign-up.
        </p>
        <p>
          This policy explains what information the app collects, how it is used, where it is stored, who it is shared with, and how to
          have it removed. It covers information from a connected Google account (a YouTube channel) in a section of its own.
        </p>
      </div>

      <Part id="collects" title="1. What the app collects">
        <p>
          <strong>Account details.</strong> The email address and password you sign in with. The password is stored only as a one-way
          hash by the sign-in service; the app never sees it in readable form.
        </p>
        <p>
          <strong>What you put into the app.</strong> The brand&apos;s profile and rules, post ideas, scripts, captions, schedules, and
          the files you upload: photos, videos, audio, including a recording of your voice if you choose to have your own voice copied.
        </p>
        <p>
          <strong>What the app makes for you.</strong> Drafts, voiceovers, videos, slide images, and a record of which AI model produced
          what, with its timing and size.
        </p>
        <p>
          <strong>Connections you choose to make.</strong> When you connect an outside account (YouTube, Facebook, Instagram, LinkedIn, or a file
          store such as Google Drive or Box), the app stores the access tokens that account issues, and the name and ID of the channel,
          page or folder, so it can show what is connected and act for you there.
        </p>
        <p>
          <strong>Technical records.</strong> The hosting provider records ordinary web server logs (IP address, browser type, the page
          requested, the time). The app itself records when its background jobs ran.
        </p>
        <p>The app does not collect location, contacts, payment details or advertising identifiers, and it runs no analytics or advertising trackers.</p>
      </Part>

      <Part id="google" title="2. Information from your Google account (YouTube)">
        <p>
          The app uses <strong>YouTube API Services</strong> to publish to the YouTube channel you connect. Connecting is optional and is
          done by the brand&apos;s owner on Google&apos;s own sign-in screen. By connecting a YouTube channel you also agree to the{" "}
          <A href="https://www.youtube.com/t/terms">YouTube Terms of Service</A>. Google&apos;s handling of your information is described
          in the <A href="http://www.google.com/policies/privacy">Google Privacy Policy</A>.
        </p>
        <p>
          <strong>What the app accesses.</strong> With your consent, Google gives the app an access token and a refresh token, and the
          app reads the connected channel&apos;s name and ID. It asks for three permissions:
        </p>
        <ul className="list-disc space-y-1 pl-5">
          <li>
            <code>youtube.upload</code>: to upload the videos made in the app that you approved and scheduled.
          </li>
          <li>
            <code>youtube.readonly</code>: to read the channel&apos;s name and ID, so the app can show which channel is connected.
          </li>
          <li>
            <code>youtube.force-ssl</code>: to add a caption track to a video the app has just uploaded. Google grants this permission
            more broadly than the app uses it; the app uses it for caption tracks only.
          </li>
        </ul>
        <p>
          <strong>How the app uses it.</strong> Only to upload your approved videos, with the title, description, hashtags and captions
          you approved, at the time you scheduled, and to show the connected channel&apos;s name. The app does not read, change or delete
          your existing videos, comments, playlists, subscribers or messages, and it does not read your Google account&apos;s email
          address, contacts or files.
        </p>
        <p>
          <strong>How it is stored.</strong> The tokens are kept in an encrypted vault in the app&apos;s database and can be read only by
          the app&apos;s server when it publishes for you. The channel&apos;s name and ID are kept in the database with the brand they
          belong to. Nothing from your Google account is stored in your browser.
        </p>
        <p>
          <strong>Who it is shared with.</strong> Nobody. Information received from Google is not sold, not shared with other people or
          companies, not used for advertising, not used to train AI models, and not sent to any AI model. It is read by no person,
          except by the owner in the ordinary use of the app (the channel&apos;s name is shown on the Channels page).
        </p>
        <p>
          The app&apos;s use and transfer of information received from Google APIs to any other app adheres to the{" "}
          <A href="https://developers.google.com/terms/api-services-user-data-policy">Google API Services User Data Policy</A>, including
          the Limited Use requirements.
        </p>
        <p>
          <strong>How to withdraw it.</strong> In the app, open Channels and press Disconnect: the app asks Google to revoke the tokens
          and deletes them and the channel&apos;s name and ID at once. You can also remove the app&apos;s access from your Google account
          on Google&apos;s{" "}
          <A href="https://security.google.com/settings/security/permissions">security settings page</A>. The tokens then stop working
          immediately; the app notices within a day, stops trying to use them, and deletes what it stored about the connection within
          30 days at the latest, or at once when you press Disconnect.
        </p>
      </Part>

      <Part id="other-accounts" title="3. Other accounts you may connect">
        <p>
          <strong>Facebook and Instagram.</strong> If you connect a Facebook Page and its Instagram account, the app stores the Page
          token Meta issues and the Page&apos;s and account&apos;s name and ID, and uses them only to publish your approved posts there.
          If you connect Instagram with Instagram&apos;s own login instead, the app stores the Instagram access token, the account&apos;s
          username and ID, and renews the token before it runs out; it asks only for permission to read the account&apos;s basic details
          and to publish to it.
        </p>
        <p>
          <strong>LinkedIn.</strong> If you connect your LinkedIn profile, the app asks LinkedIn for permission to sign you in (your
          name and member ID) and to post on your behalf. It stores the access token LinkedIn issues and your name and member ID, and
          uses them only to publish your approved posts on your own profile. It does not read your connections, messages, feed or
          other posts.
        </p>
        <p>
          <strong>Google Drive, Box or another file store.</strong> If you connect one to hold the app&apos;s files, the app can reach
          only the files and folder it creates there (for Google Drive it asks for the <code>drive.file</code> permission, which covers
          files the app itself created and nothing else in your Drive). It stores your finished videos, voiceovers and uploads there.
        </p>
        <p>
          Each of these connections can be removed in the app, which deletes its stored tokens. How to end the app&apos;s access on each
          service as well is on the page{" "}
          <Link href="/data-deletion" className="text-accent underline-offset-2 hover:underline">
            Deleting your data
          </Link>
          .
        </p>
      </Part>

      <Part id="use" title="4. How the app uses information">
        <ul className="list-disc space-y-1 pl-5">
          <li>To sign you in and keep your session.</li>
          <li>To plan, write, voice, edit and assemble the posts you ask for.</li>
          <li>To publish the posts you approved to the accounts you connected, at the times you set.</li>
          <li>To show you what was done, what is waiting and what failed.</li>
          <li>To keep the service working and secure.</li>
        </ul>
        <p>Information is not used for advertising, is not sold, and is not used to build profiles of anyone.</p>
      </Part>

      <Part id="processors" title="5. Services that process information for the app">
        <p>The app runs on services chosen by its owner. Each receives only what it needs for its part:</p>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-left text-sm">
            <thead>
              <tr className="border-b border-border">
                <th scope="col" className="px-2 py-2">Service</th>
                <th scope="col" className="px-2 py-2">Its part</th>
                <th scope="col" className="px-2 py-2">What it receives</th>
              </tr>
            </thead>
            <tbody className="align-top">
              {[
                ["Vercel", "Hosts the app.", "Web requests, with ordinary server logs."],
                ["Supabase", "Database, file storage and sign-in.", "Everything stored in the app, including the encrypted vault that holds tokens and keys."],
                ["GitHub Actions", "Runs the worker that records voiceovers and builds videos and slide images.", "The script, pictures, clips, music and logo of the post being built. It receives no tokens for your Google, Facebook, Instagram or LinkedIn accounts."],
                ["AI model providers the owner has switched on", "Write and review drafts, describe uploaded pictures.", "The brand's rules, research notes and draft text; a picture you uploaded when it is being described. Never anything from a connected Google account."],
                ["Cloudflare Workers AI", "Draws scene pictures for videos.", "A plain description of a scene (for example “a person working at a laptop”). No personal information."],
                ["Microsoft Azure Speech (only if the owner set it up)", "Reads a script aloud.", "The words of the script."],
                ["YouTube, Facebook, Instagram, LinkedIn", "Publish your posts, when you connected them.", "The video or images, title, description, hashtags and captions of a post you approved."],
                ["A file store you connected (optional)", "Holds the app's files.", "Your uploads and the finished files the app makes."],
              ].map(([service, part, receives]) => (
                <tr key={service} className="border-b border-border last:border-b-0">
                  <td className="px-2 py-2 font-medium">{service}</td>
                  <td className="px-2 py-2">{part}</td>
                  <td className="px-2 py-2">{receives}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p>
          Unless the owner set up Azure, voiceovers are recorded on the worker with open-source software. Speech recognition of your own
          footage and, if you use it, the copying of your own voice always run there: your recordings are not sent to a voice company.
        </p>
        <p>Apart from these services, and where the law requires it, information is not disclosed to anyone.</p>
      </Part>

      <Part id="cookies" title="6. Cookies and storage in your browser">
        <p>
          The app sets only the cookies needed to keep you signed in and, briefly, to complete a connection to an outside account. It
          keeps a copy of its own pages in your browser so it opens quickly. There are no advertising or analytics cookies, and no third
          party serves content or advertisements inside the app.
        </p>
      </Part>

      <Part id="security" title="7. How information is protected">
        <p>
          All traffic uses HTTPS. Tokens and API keys are kept in an encrypted vault that only the app&apos;s server can read. Each
          person sees only the brands they belong to, enforced by the database itself. Background jobs identify themselves with a secret
          that is not stored in the app&apos;s code.
        </p>
      </Part>

      <Part id="retention" title="8. How long information is kept, and how to delete it">
        <ul className="list-disc space-y-1 pl-5">
          <li>Posts, drafts and uploaded files are kept until you delete them in the app.</li>
          <li>The tokens and details of a connected account are deleted when you disconnect it (see section 2 for Google accounts).</li>
          <li>Records of background jobs and AI calls are kept to show what happened and to estimate usage.</li>
          <li>
            To have your account and everything stored about you deleted, write to {contact}. It is deleted within 30 days, except what
            the law requires to be kept.
          </li>
        </ul>
        <p>Content already published to YouTube, Facebook, Instagram or LinkedIn stays on those services until you remove it there.</p>
      </Part>

      <Part id="rights" title="9. Your choices">
        <p>
          You can see and correct what the app holds about you by signing in, ask for a copy or for deletion by writing to the address
          below, disconnect any outside account at any time, and withdraw the app&apos;s access to your Google account on Google&apos;s{" "}
          <A href="https://security.google.com/settings/security/permissions">security settings page</A>.
        </p>
      </Part>

      <Part id="children" title="10. Children">
        <p>The app is a work tool for adults and is not directed to children. It does not knowingly collect information from children.</p>
      </Part>

      <Part id="changes" title="11. Changes to this policy">
        <p>
          When this policy changes, the new version is published on this page with a new date. If the app starts using information
          from a Google account in a new way, you are asked to consent again before it does.
        </p>
      </Part>

      <Part id="contact" title="12. Contact">
        <p>
          Questions or complaints about privacy, and requests to delete information, go to {operator} at {contact}.
        </p>
        <p>
          See also the <Link href="/terms" className="text-accent">terms of use</Link>.
        </p>
      </Part>
    </article>
  );
}

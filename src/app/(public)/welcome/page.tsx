import type { Metadata } from "next";
import Link from "@/components/app-link";
import { publicFacts } from "@/lib/public-site";

export const dynamic = "force-dynamic";

// The public home page. Signed-out visitors to the app's address see this
// (the sign-in guard shows it in place of the dashboard). It says what the
// app does and how it uses a connected Google account, and carries the code
// that proves to Google the address belongs to the owner.
export async function generateMetadata(): Promise<Metadata> {
  const { appName, operator, site } = await publicFacts();
  return {
    title: { absolute: appName },
    description: `${appName} is the private content studio of ${operator}: it plans, writes, voices, edits and publishes short videos and carousels to the owner's own channels.`,
    ...(site.googleVerification ? { verification: { google: site.googleVerification } } : {}),
  };
}

export default async function WelcomePage() {
  const { appName, operator, site } = await publicFacts();
  return (
    <div className="space-y-6">
      <section>
        <h1 className="text-3xl font-bold">{appName}</h1>
        <p className="mt-3 text-base">
          {appName} is the private content studio of {operator}. It helps a small team plan, write, voice, edit and publish short
          videos and carousels to the brand&apos;s own social channels, with a person approving every post before it goes out.
        </p>
      </section>

      <section className="card">
        <h2 className="mb-2 text-lg font-semibold">What it does</h2>
        <ul className="list-disc space-y-1 pl-5 text-sm">
          <li>Keeps the brand&apos;s rules in one place: its voice, topics, logo, colours and posting times.</li>
          <li>Collects research and proposes a plan of posts for the month, which the owner accepts or dismisses.</li>
          <li>Writes each post with an AI model, has it reviewed by a second model, and checks it against the brand&apos;s rules.</li>
          <li>Records a voiceover, builds a vertical video with captions and the brand&apos;s watermark, or draws the slides of a carousel.</li>
          <li>Edits the owner&apos;s own raw footage into short videos.</li>
          <li>Shows every finished post to the owner for approval. Nothing is published without it.</li>
          <li>Publishes approved posts at the scheduled time to the accounts the owner has connected.</li>
        </ul>
      </section>

      <section className="card" id="google">
        <h2 className="mb-2 text-lg font-semibold">How it uses a Google account</h2>
        <p className="text-sm">
          The owner can connect the brand&apos;s <strong>YouTube channel</strong> so that approved videos are uploaded to it. The app asks
          Google for permission to do exactly three things:
        </p>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
          <li>
            <strong>Upload videos</strong> to the connected channel: the videos made in this app that the owner approved and scheduled.
          </li>
          <li>
            <strong>Read the channel&apos;s name and ID</strong>, to show which channel is connected.
          </li>
          <li>
            <strong>Add a caption track</strong> to a video it has just uploaded, so viewers can read or translate the words.
          </li>
        </ul>
        <p className="mt-2 text-sm">
          It does not read, change or delete the channel&apos;s existing videos, comments, playlists or messages, and it does not read the
          Google account&apos;s email, contacts or files. What it receives from Google is used only to provide these features. It is never
          sold, never used for advertising, and never sent to an AI model. The connection can be removed at any time, in the app
          (Channels → Disconnect) or in the Google account&apos;s own{" "}
          <a href="https://security.google.com/settings/security/permissions" className="text-accent">
            security settings
          </a>
          .
        </p>
        <p className="mt-2 text-sm">
          The details are in the{" "}
          <Link href="/policy" className="font-medium text-accent">
            privacy policy
          </Link>
          . The app uses YouTube API Services; use of the YouTube connection is also subject to the{" "}
          <a href="https://www.youtube.com/t/terms" className="text-accent">
            YouTube Terms of Service
          </a>{" "}
          and the{" "}
          <a href="http://www.google.com/policies/privacy" className="text-accent">
            Google Privacy Policy
          </a>
          .
        </p>
      </section>

      <section className="card">
        <h2 className="mb-2 text-lg font-semibold">Who can use it</h2>
        <p className="text-sm">
          This is a private tool. Accounts are created by the owner for the brand&apos;s own team; there is no public sign-up. If you have
          an account, sign in below.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Link href="/login" className="btn">
            Sign in
          </Link>
          <Link href="/policy" className="text-sm font-medium text-accent">
            Privacy policy
          </Link>
          <Link href="/terms" className="text-sm font-medium text-accent">
            Terms of use
          </Link>
        </div>
        {site.contactEmail && (
          <p className="hint mt-3">
            Questions: <a href={`mailto:${site.contactEmail}`} className="text-accent">{site.contactEmail}</a>
          </p>
        )}
      </section>
    </div>
  );
}

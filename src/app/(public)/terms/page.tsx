import type { Metadata } from "next";
import Link from "@/components/app-link";
import type { ReactNode } from "react";
import { publicFacts } from "@/lib/public-site";
import { POLICY_UPDATED } from "@/lib/public-site-core";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const { appName } = await publicFacts();
  return { title: { absolute: `Terms of use · ${appName}` }, description: `The terms on which ${appName} may be used.` };
}

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="mb-2 mt-8 text-xl font-semibold">{title}</h2>
      <div className="space-y-3 text-sm leading-6">{children}</div>
    </section>
  );
}

export default async function TermsPage() {
  const { appName, operator, site } = await publicFacts();
  return (
    <article>
      <h1 className="text-3xl font-bold">Terms of use</h1>
      <p className="hint mt-2">Last updated: {POLICY_UPDATED}</p>

      <div className="mt-4 space-y-3 text-sm leading-6">
        <p>
          {appName} (“the app”) is a private content studio run by {operator}. These terms apply to everyone who signs in to it. By
          using the app you agree to them.
        </p>
      </div>

      <Part title="1. Who may use the app">
        <p>
          The app is for the owner and the people the owner invites. There is no public sign-up. Keep your sign-in details to yourself,
          and tell the owner at once if you think someone else has used them.
        </p>
      </Part>

      <Part title="2. What you are responsible for">
        <ul className="list-disc space-y-1 pl-5">
          <li>Everything you upload, write, approve and publish through the app, and for having the right to use it.</li>
          <li>Reading each post before you approve it. The app drafts with AI models, which can be wrong; approval is your decision.</li>
          <li>Using a copy of a voice only when the voice is your own, or you have that person&apos;s clear permission.</li>
          <li>Following the rules of each service you publish to.</li>
        </ul>
      </Part>

      <Part title="3. YouTube, Facebook, Instagram and LinkedIn">
        <p>
          The app uses YouTube API Services to upload videos to the YouTube channel you connect. By using the app to publish to
          YouTube, you agree to be bound by the{" "}
          <a href="https://www.youtube.com/t/terms" className="text-accent">
            YouTube Terms of Service
          </a>
          . Google&apos;s handling of your information is described in the{" "}
          <a href="http://www.google.com/policies/privacy" className="text-accent">
            Google Privacy Policy
          </a>
          . Publishing to Facebook and Instagram is subject to Meta&apos;s terms for those services, and publishing to LinkedIn to the{" "}
          <a href="https://www.linkedin.com/legal/user-agreement" className="text-accent">
            LinkedIn User Agreement
          </a>
          .
        </p>
        <p>
          You can disconnect any of these accounts in the app at any time, and remove the app&apos;s access to your Google account on
          Google&apos;s{" "}
          <a href="https://security.google.com/settings/security/permissions" className="text-accent">
            security settings page
          </a>
          .
        </p>
      </Part>

      <Part title="4. What you must not do">
        <ul className="list-disc space-y-1 pl-5">
          <li>Publish anything unlawful, deceptive, hateful or harassing, or that infringes someone else&apos;s rights.</li>
          <li>Impersonate another person or brand.</li>
          <li>Try to reach information that is not yours, or interfere with the app&apos;s working.</li>
        </ul>
      </Part>

      <Part title="5. Your content">
        <p>
          What you upload and create remains yours. You give the app permission to store it, process it and send it to the services
          listed in the{" "}
          <Link href="/policy" className="text-accent">
            privacy policy
          </Link>{" "}
          only as needed to do what you ask.
        </p>
      </Part>

      <Part title="6. Privacy">
        <p>
          How information is collected, used, stored and shared, including information from a connected Google account, is set out in
          the{" "}
          <Link href="/policy" className="text-accent">
            privacy policy
          </Link>
          , which forms part of these terms.
        </p>
      </Part>

      <Part title="7. No guarantee">
        <p>
          The app is provided as it is. It depends on outside services (hosting, AI models, social networks) that can change or fail,
          so it may at times be unavailable or behave differently. To the extent the law allows, {operator} is not liable for loss
          arising from its use.
        </p>
      </Part>

      <Part title="8. Changes and ending use">
        <p>
          These terms may be updated; the new version is published on this page with a new date. The owner may end anyone&apos;s access.
          You can stop using the app at any time and ask for your information to be deleted, as the privacy policy describes.
        </p>
      </Part>

      <Part title="9. Contact">
        <p>
          Questions about these terms go to {operator}
          {site.contactEmail ? (
            <>
              {" "}
              at{" "}
              <a href={`mailto:${site.contactEmail}`} className="text-accent">
                {site.contactEmail}
              </a>
            </>
          ) : null}
          .
        </p>
      </Part>
    </article>
  );
}

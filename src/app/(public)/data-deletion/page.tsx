import type { Metadata } from "next";
import Link from "@/components/app-link";
import type { ReactNode } from "react";
import { publicFacts } from "@/lib/public-site";
import { POLICY_UPDATED } from "@/lib/public-site-core";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const { appName } = await publicFacts();
  return { title: { absolute: `Deleting your data · ${appName}` }, description: `How to remove ${appName}'s access to a connected account and have the information it stores deleted.` };
}

function Part({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} className="scroll-mt-4">
      <h2 className="mb-2 mt-8 text-xl font-semibold">{title}</h2>
      <div className="space-y-3 text-sm leading-6">{children}</div>
    </section>
  );
}

// How to have data deleted. Meta asks every app that uses Facebook Login for
// an address like this one ("User data deletion" in its App settings), and
// Google's review reads the same promises in the privacy policy. Every step
// described here is what the app actually does; change the two together.
export default async function DataDeletionPage() {
  const { appName, operator, site } = await publicFacts();
  const contact = site.contactEmail ? (
    <a href={`mailto:${site.contactEmail}`} className="text-accent underline-offset-2 hover:underline">
      {site.contactEmail}
    </a>
  ) : (
    <>the contact address the owner gave Google and Meta for this app</>
  );

  return (
    <article>
      <h1 className="text-3xl font-bold">Deleting your data</h1>
      <p className="hint mt-2">Last updated: {POLICY_UPDATED}</p>

      <div className="mt-4 space-y-3 text-sm leading-6">
        <p>
          {appName} is a private content studio run by {operator}. It is used only by its owner and the people the owner invites. This
          page explains how to end its access to an account you connected, and how to have what it stores about you deleted.
        </p>
      </div>

      <Part id="facebook" title="1. Facebook and Instagram">
        <p>
          When a Facebook Page and its Instagram account are connected, the app stores the Page access token Meta issues, the Page&apos;s
          and the Instagram account&apos;s name and ID, and the IDs of the posts it published for you. When Instagram is connected with
          its own login, it stores that Instagram access token and the account&apos;s username and ID instead. It does not read your messages,
          friends, followers or other posts, and it stores nothing else from Meta.
        </p>
        <ol className="list-decimal space-y-2 pl-5">
          <li>
            <strong>In the app:</strong> sign in, open <strong>Channels</strong> and press <strong>Disconnect</strong> beside Facebook
            or Instagram. The stored token and the account&apos;s name and ID are deleted at once.
          </li>
          <li>
            <strong>On Facebook:</strong> open Settings and privacy → Settings → <strong>Business integrations</strong> (on some
            accounts it is called <strong>Apps and websites</strong>), choose {appName} and remove it. Meta then ends the app&apos;s
            access immediately; the app notices within a day, stops using what it holds, and deletes it within 30 days.
          </li>
          <li>
            <strong>On Instagram:</strong> open Settings → <strong>Website permissions</strong> → <strong>Apps and websites</strong>,
            choose {appName} and remove it.
          </li>
        </ol>
        <p>
          Posts the app already published stay on Facebook and Instagram until you delete them there, as with any post you make yourself.
        </p>
      </Part>

      <Part id="linkedin" title="2. LinkedIn">
        <p>
          When your LinkedIn profile is connected, the app stores the access token LinkedIn issues and your name and member ID, and the
          IDs of the posts it published for you. In the app, open <strong>Channels</strong> and press <strong>Disconnect</strong> beside
          LinkedIn: the token and your name and ID are deleted at once. On LinkedIn, open Settings → <strong>Data privacy</strong> →{" "}
          <strong>Permitted services</strong>, choose the app and remove it. LinkedIn also ends the app&apos;s access by itself 60 days
          after you connected. Posts already published stay on LinkedIn until you delete them there.
        </p>
      </Part>

      <Part id="google" title="3. YouTube (Google)">
        <p>
          In the app, open <strong>Channels</strong> and press <strong>Disconnect</strong>: the app asks Google to revoke its access and
          deletes the stored tokens and the channel&apos;s name and ID at once. You can also remove the app on Google&apos;s{" "}
          <a href="https://security.google.com/settings/security/permissions" className="text-accent underline-offset-2 hover:underline">
            security settings page
          </a>
          . Videos already uploaded stay on YouTube until you delete them there.
        </p>
      </Part>

      <Part id="everything" title="4. Everything else">
        <p>
          To have your account and everything the app stores about you deleted (your sign-in, drafts, posts, uploaded files and
          connected accounts), write to {contact} from the address you sign in with. It is deleted within 30 days, and you are told when
          it is done. Information the law requires to be kept is kept only for as long as it requires.
        </p>
        <p>
          The full details are in the{" "}
          <Link href="/policy" className="text-accent underline-offset-2 hover:underline">
            privacy policy
          </Link>
          .
        </p>
      </Part>
    </article>
  );
}

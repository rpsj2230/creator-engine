import "server-only";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Markdown } from "@/lib/guide/markdown";

// The Guide's parts for the owner of this installation only: deploying the app
// to a new client and sending them changes, read from docs/clients, and how to
// connect each service for a client (from the setup checklist). The client
// template replaces this file with an empty one, so none of it ever reaches
// the template or a client's copy.

const OWNER_HOST = "social.rupash.indevs.in";
const OWNER_BACKUP_HOST = "creator-engine-beta.vercel.app";

export const OWNER_GUIDE_PARTS: { id: string; title: string }[] = [
  { id: "part-new-client", title: "Part 2 — Deploy the app to a new client" },
  { id: "part-send-changes", title: "Part 3 — Send changes to clients" },
  { id: "part-services", title: "Connecting services for a client" },
];

// Each path is written out in full, so only these files travel with the page.
function read(load: () => string): string | null {
  try {
    return load();
  } catch {
    return null;
  }
}

// The service steps of the setup checklist, made general for any client.
function servicesFrom(checklist: string | null): string | null {
  if (!checklist) return null;
  const start = checklist.indexOf("## Part B");
  const end = checklist.indexOf("## Not yet proven");
  if (start < 0) return null;
  const body = checklist
    .slice(start, end > start ? end : undefined)
    .replace(/^## Part B — Optional extras: where to get them, where they go/m, "## Optional extras: where to get them, where they go")
    .replace(/^## Part C — Check the system yourself/m, "## Checking the system yourself")
    .replaceAll(OWNER_HOST, "YOUR-APP-ADDRESS")
    .replaceAll(OWNER_BACKUP_HOST, "YOUR-PROJECT.vercel.app");
  return [
    "# Connecting services for a client",
    "",
    "Wherever an address is asked for, use the client's app address in place of `YOUR-APP-ADDRESS`, and their Vercel address in place of `YOUR-PROJECT.vercel.app`. Create each developer app (Google, Meta, LinkedIn) in the client's own account.",
    "",
    body,
  ].join("\n");
}

export function OwnerGuide() {
  const parts = [
    { ...OWNER_GUIDE_PARTS[0], source: read(() => readFileSync(join(process.cwd(), "docs", "clients", "new-client.md"), "utf8")) },
    { ...OWNER_GUIDE_PARTS[1], source: read(() => readFileSync(join(process.cwd(), "docs", "clients", "send-changes.md"), "utf8")) },
    { ...OWNER_GUIDE_PARTS[2], source: servicesFrom(read(() => readFileSync(join(process.cwd(), "SETUP_CHECKLIST.md"), "utf8"))) },
  ];
  return (
    <>
      {parts.map((part) => (
        <section key={part.id} id={part.id} className="card mb-6 scroll-mt-4">
          <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">Only in your app · never in the template or a client&apos;s copy</p>
          {part.source ? (
            <div className="space-y-3">
              <Markdown source={part.source} headingOffset={1} />
            </div>
          ) : (
            <p className="text-sm text-danger">{part.title}: this part could not be read.</p>
          )}
        </section>
      ))}
    </>
  );
}

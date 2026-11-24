import Link from "next/link";

// Everything the brand knows lives under Brand Brain: its constitution, pillars,
// verified personal knowledge, media, writing playbook, research, storage and history.
const TABS = [
  { href: "/brain", label: "Constitution" },
  { href: "/brain/pillars", label: "Content pillars" },
  { href: "/brain/knowledge", label: "Personal knowledge" },
  { href: "/brain/kit", label: "Brand Kit" },
  { href: "/brain/covers", label: "Channel covers" },
  { href: "/brain/media", label: "Media library" },
  { href: "/brain/playbook", label: "Writing playbook" },
  { href: "/brain/evergreen", label: "Evergreen bank" },
  { href: "/brain/research", label: "Research" },
  { href: "/storage", label: "Storage" },
  { href: "/brain/history", label: "Change history" },
];

export function BrainNav({ current }: { current: string }) {
  return (
    <nav className="mb-6 flex gap-2 overflow-x-auto" aria-label="Brand Brain sections">
      {TABS.map((tab) => (
        <Link
          key={tab.href}
          href={tab.href}
          aria-current={tab.href === current ? "page" : undefined}
          className={`whitespace-nowrap rounded-full border px-3 py-1 text-sm font-medium ${
            tab.href === current ? "border-accent bg-accent text-accent-text" : "border-border text-muted hover:text-text"
          }`}
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}

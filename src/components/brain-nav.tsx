import Link from "next/link";

const TABS = [
  { href: "/brain", label: "Constitution" },
  { href: "/brain/pillars", label: "Content pillars" },
  { href: "/brain/knowledge", label: "Personal knowledge" },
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

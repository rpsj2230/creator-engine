import Link from "@/components/app-link";

const TABS = [
  { href: "/ai", label: "Providers and usage" },
  { href: "/ai/agents", label: "Agent team" },
];

export function AiNav({ current }: { current: string }) {
  return (
    <nav className="mb-6 flex gap-2 overflow-x-auto" aria-label="AI sections">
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

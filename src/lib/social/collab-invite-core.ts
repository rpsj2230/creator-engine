// YouTube Collab invites sent by WhatsApp. YouTube gives apps no way to add a
// collaborator or read the invite link, so the owner adds them in Studio,
// copies the invite link and pastes it here; the app then writes one message
// with every invite waiting (title, hook and link), to copy or open in
// WhatsApp. Pure, so it can be tested.

export const COLLAB_LINK_ACTION = "youtube.collab_link";
export const MAX_LINKS = 5;

export type InviteItem = { videoId: string; title: string; hook: string; who: string; links: string[] };

// The invite links in what the owner pasted (one per collaborator, at most five).
// A video's own Studio or watch page is not an invite and is refused.
export function parseInviteLinks(text: string): { links: string[]; problem: string | null } {
  const found = text.match(/https?:\/\/[^\s<>"')\]]+/gi) ?? [];
  const links: string[] = [];
  for (const raw of found) {
    const cleaned = raw.replace(/[.,;:!?]+$/, "");
    let url: URL;
    try {
      url = new URL(cleaned);
    } catch {
      continue;
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") continue;
    const host = url.hostname.toLowerCase();
    if (host === "studio.youtube.com" && /^\/video\/[\w-]+\/(edit|analytics|comments)/.test(url.pathname)) {
      return { links: [], problem: "That is the video's page in YouTube Studio, not the invite link. Copy the link YouTube offers under Collaboration after you Save." };
    }
    if ((host.endsWith("youtube.com") && url.pathname === "/watch") || host === "youtu.be" || /^\/shorts\//.test(url.pathname)) {
      return { links: [], problem: "That is the video's own link, not the invite link. Copy the link YouTube offers under Collaboration after you Save." };
    }
    const href = url.toString();
    if (!links.includes(href)) links.push(href);
    if (links.length >= MAX_LINKS) break;
  }
  if (links.length === 0) return { links, problem: "Paste the invite link you copied from YouTube Studio (it starts with https://)." };
  return { links, problem: null };
}

// "Ragini (@raginivlogs)" → "Ragini"; "Ragini and Asha" stays as it is.
export function greetingName(who: string): string {
  const name = who
    .replace(/\(\s*@[^)]*\)/g, "")
    .replace(/@[\w.-]+/g, "")
    .replace(/\s+/g, " ")
    .replace(/\s+([,&])/g, "$1")
    .trim()
    .replace(/(^(and|&|,)\s*)|(\s*(and|&|,)$)/gi, "")
    .trim();
  return name || "there";
}

// Invites waiting to be sent, one group per collaborator (as named on the post).
export function groupInvites(items: InviteItem[]): { who: string; items: InviteItem[] }[] {
  const groups = new Map<string, InviteItem[]>();
  for (const item of items) {
    if (item.links.length === 0) continue;
    const key = item.who.trim() || "your collaborator";
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  return [...groups.entries()].map(([who, list]) => ({ who, items: list }));
}

const clip = (text: string, max: number) => {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
};

// The WhatsApp message for one collaborator: every invite, with the video's
// title and hook so they know which video each link is for.
export function inviteMessage(who: string, items: InviteItem[]): string {
  const n = items.length;
  const lines = [
    `Hi ${greetingName(who)}, ${n === 1 ? "here is a YouTube collab invite" : `here are YouTube collab invites for ${n} videos`}. Please open ${n === 1 ? "it" : "each link"} while signed in to your channel, check the video and press Accept:`,
    "",
  ];
  items.forEach((item, i) => {
    lines.push(`${n === 1 ? "" : `${i + 1}. `}${clip(item.title, 120)}`);
    const hook = clip(item.hook, 160);
    if (hook && hook.toLowerCase() !== item.title.trim().toLowerCase()) lines.push(`"${hook}"`);
    for (const link of item.links) lines.push(link);
    lines.push("");
  });
  lines.push("Thank you!");
  return lines.join("\n");
}

// Opens WhatsApp with the message filled in; the owner picks the contact.
export const whatsappHref = (message: string) => `https://wa.me/?text=${encodeURIComponent(message)}`;

// The brand's own account, named correctly on each channel. A caption is
// written once for every channel, and the sign-off and the writers often name
// the brand's account in it ("Follow @brand for more"). Each channel has its
// own name for that account (an Instagram username, a YouTube handle, a
// Facebook Page's name), so at publishing every mention of the brand's own
// account is put in the form of the channel the post goes to. Other accounts
// (collaborators), email addresses and hashtags are left as they are. Pure.

export type HandleChannel = "youtube" | "instagram" | "facebook" | "linkedin";

// What the brand's own accounts are known as: the Brand Kit's handle and
// profiles, the brand's name, and what each channel's account is called.
export type OwnAccounts = {
  handle?: string | null;
  brandName?: string | null;
  profiles?: (string | null | undefined)[];
  accounts?: (string | null | undefined)[];
};

// Letters, digits, "_" and "." as in Instagram, YouTube and X usernames.
const HANDLE_CHARS = /^[A-Za-z0-9_.-]{1,60}$/;

// The comparable form of a handle or a name: letters and digits only, lower
// case, so "@the_nri_brand", "@TheNRIBrand", "the.nri.brand" and the name
// "The NRI Brand" are all one account.
export function handleKey(value: string | null | undefined): string {
  return (value ?? "")
    .toLowerCase()
    .replace(/^@+/, "")
    .replace(/[^a-z0-9]/g, "");
}

// "@name" from what the owner typed or a channel gave: "@name", "name", or a
// profile address ("instagram.com/name", "youtube.com/@Name",
// "facebook.com/name"). "" when there is no handle in it: a numeric page
// address, a channel id, or a name with spaces.
export function asHandle(value: string | null | undefined): string {
  let text = (value ?? "").trim();
  if (!text) return "";
  if (/^(https?:\/\/)?([a-z0-9-]+\.)*(instagram|youtube|facebook|fb|linkedin|x|twitter|threads)\.(com|net)\//i.test(text)) {
    const path = text.replace(/^(https?:\/\/)?[^/]+\//i, "").split(/[?#]/)[0].replace(/\/+$/, "");
    const parts = path.split("/").filter(Boolean);
    // youtube.com/@Name, instagram.com/name, facebook.com/name. Not
    // youtube.com/channel/UC..., facebook.com/profile.php, linkedin.com/in/name
    // (a person's page is not an @handle).
    if (parts.length !== 1 || /\.php$/i.test(parts[0])) return "";
    text = parts[0];
  }
  const name = text.replace(/^@+/, "");
  if (!HANDLE_CHARS.test(name) || /^[.\-]|[.\-]$/.test(name) || /^\d+$/.test(name)) return "";
  return `@${name}`;
}

// The keys of every name the brand's own accounts go by. Very short keys are
// left out, so a two-letter brand name never claims someone else's account.
export function ownHandleKeys(own: OwnAccounts): Set<string> {
  const keys = new Set<string>();
  const add = (key: string) => {
    if (key.length >= 4) keys.add(key);
  };
  for (const value of [own.handle, ...(own.profiles ?? []), ...(own.accounts ?? [])]) {
    const handle = asHandle(value);
    if (handle) add(handleKey(handle));
  }
  add(handleKey(own.brandName));
  return keys;
}

// The handle to use: what the channel itself says the account is called
// (`found`), in the owner's spelling when the owner typed the same handle
// (YouTube handles ignore case: "@TheBrand" reads better than "@thebrand").
// Without the channel's answer, what the owner typed. "" when neither is known.
export function pickHandle(found: string | null | undefined, typed: string | null | undefined): string {
  const fromChannel = asHandle(found);
  const fromOwner = asHandle(typed);
  if (fromChannel && fromOwner && fromChannel.toLowerCase() === fromOwner.toLowerCase()) return fromOwner;
  return fromChannel || fromOwner;
}

// How a post on this channel names the brand's own account. Instagram and
// YouTube take the @handle, which links to the account. Facebook and
// LinkedIn do not turn a typed @handle into a link, and the post is already
// on the brand's Page, so they take the Page's (or the brand's) name. "" when
// nothing is known: the caption is then left as it was written.
export function channelMention(
  platform: HandleChannel,
  known: { found?: string | null; profile?: string | null; account?: string | null; pageName?: string | null; brandName?: string | null },
): string {
  if (platform === "instagram" || platform === "youtube") {
    // An Instagram account signed in with its own login is stored as "@username".
    const typed = asHandle(known.profile) || (known.account?.trim().startsWith("@") ? known.account : "");
    return pickHandle(known.found, typed);
  }
  if (platform === "facebook") return (known.pageName ?? "").trim() || (known.brandName ?? "").trim();
  return (known.brandName ?? "").trim();
}

// Every @mention of the brand's own account in the text, in the channel's
// form. An "@" inside a word (an email address) is not a mention, a mention
// ends before a closing full stop, and hashtags are not touched.
export function withOwnHandle(text: string, keys: Set<string>, mention: string): string {
  const to = mention.trim();
  if (!text || !to || keys.size === 0) return text;
  return text.replace(/(^|[^A-Za-z0-9_.@#/])@([A-Za-z0-9_.]*[A-Za-z0-9_])/g, (whole, before: string, name: string) => (keys.has(handleKey(name)) ? `${before}${to}` : whole));
}

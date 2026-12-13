import "server-only";
import type { BrandIdentity } from "@/lib/brand-kit/identity";
import { asHandle, channelMention, ownHandleKeys, withOwnHandle, type HandleChannel } from "./handles-core";
import { instagramUsername } from "./meta";
import { youtubeChannelHandle } from "./youtube";

// How a post on this channel names the brand's own account, and a function
// that puts every mention of it in a text in that form (handles-core.ts).
// Instagram and YouTube are asked what the account is called, so the post
// names the account it goes to even when the Brand Kit has an older handle;
// without an answer, the Brand Kit's profile for that channel is used.
export async function ownAccountWriter(opts: {
  platform: HandleChannel;
  identity: BrandIdentity;
  kitHandle: string | null;
  brandName: string;
  accountName: string | null;
  accessToken: string;
  igUserId?: string | null;
  igHost?: string;
  fetchImpl?: typeof fetch;
}): Promise<{ mention: string; fix: (text: string) => string; note: string }> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  let found: string | null = null;
  if (opts.platform === "instagram" && opts.igUserId) {
    const username = await instagramUsername(opts.igUserId, opts.accessToken, fetchImpl, opts.igHost);
    found = username ? `@${username}` : null;
  } else if (opts.platform === "youtube") {
    found = await youtubeChannelHandle(opts.accessToken, fetchImpl);
  }
  const profiles = opts.identity.profiles;
  const keys = ownHandleKeys({ handle: opts.kitHandle, brandName: opts.brandName, profiles: Object.values(profiles), accounts: [opts.accountName, found] });
  const mention = channelMention(opts.platform, {
    found,
    profile: opts.platform === "instagram" ? profiles.instagram : opts.platform === "youtube" ? profiles.youtube : null,
    account: opts.accountName,
    pageName: opts.platform === "facebook" ? opts.accountName : null,
    brandName: opts.brandName,
  });
  // The channel names a different account from the Brand Kit's profile: the
  // post names the account it went to, and the owner is told, in case the
  // wrong account is connected or the Brand Kit is out of date.
  const typed = opts.platform === "instagram" ? asHandle(profiles.instagram) : opts.platform === "youtube" ? asHandle(profiles.youtube) : "";
  const label = opts.platform === "instagram" ? "Instagram" : "YouTube";
  const note = found && typed && found.toLowerCase() !== typed.toLowerCase() ? `${label} names this account ${found}, but the Brand Kit's ${label} profile says ${typed}; the post names ${found}.` : "";
  return { mention, fix: (text: string) => withOwnHandle(text, keys, mention), note };
}

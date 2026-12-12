import { describe, expect, it } from "vitest";
import { asHandle, channelMention, handleKey, ownHandleKeys, pickHandle, withOwnHandle } from "@/lib/social/handles-core";
import { hasSignOff, withSignOff } from "@/lib/brand-kit/identity";
import { EMPTY_IDENTITY } from "@/lib/brand-kit/identity";

// A made-up brand: its Instagram is @the_spice_coder, its YouTube channel
// @TheSpiceCoder, its Facebook Page "The Spice Coder"; the Brand Kit still
// has the older handle @thespicecoder.
const own = { handle: "@thespicecoder", brandName: "The Spice Coder", profiles: ["@the_spice_coder", "https://www.youtube.com/@TheSpiceCoder", "", null] };
const keys = ownHandleKeys(own);

describe("handles", () => {
  it("reads a handle from what the owner typed or a channel gave", () => {
    expect(asHandle("@the_spice_coder")).toBe("@the_spice_coder");
    expect(asHandle("the_spice_coder")).toBe("@the_spice_coder");
    expect(asHandle("https://www.instagram.com/the_spice_coder/")).toBe("@the_spice_coder");
    expect(asHandle("instagram.com/the_spice_coder?igsh=abc")).toBe("@the_spice_coder");
    expect(asHandle("https://youtube.com/@TheSpiceCoder")).toBe("@TheSpiceCoder");
    expect(asHandle("https://www.facebook.com/thespicecoder")).toBe("@thespicecoder");
    // Not handles: a channel id, a numeric page, a person's LinkedIn page, a name.
    expect(asHandle("https://www.youtube.com/channel/UC123abc")).toBe("");
    expect(asHandle("https://www.facebook.com/profile.php?id=123")).toBe("");
    expect(asHandle("https://www.linkedin.com/in/someone")).toBe("");
    expect(asHandle("The Spice Coder")).toBe("");
    expect(asHandle("12345")).toBe("");
    expect(asHandle("")).toBe("");
    expect(asHandle(null)).toBe("");
  });

  it("treats every spelling of the brand's account as one", () => {
    expect(handleKey("@The_Spice.Coder")).toBe("thespicecoder");
    expect([...keys]).toEqual(["thespicecoder"]);
    // A two-letter brand name never claims someone else's account.
    expect([...ownHandleKeys({ brandName: "AI" })]).toEqual([]);
  });

  it("names the account as the channel has it", () => {
    // Instagram: the username Instagram gives, else the profile typed.
    expect(channelMention("instagram", { found: "@the_spice_coder", profile: "@thespicecoder" })).toBe("@the_spice_coder");
    expect(channelMention("instagram", { found: null, profile: "instagram.com/the_spice_coder" })).toBe("@the_spice_coder");
    // An Instagram account signed in with its own login is stored as "@username".
    expect(channelMention("instagram", { found: null, profile: "", account: "@the_spice_coder" })).toBe("@the_spice_coder");
    // The Page's name is not a handle.
    expect(channelMention("instagram", { found: null, profile: "", account: "The Spice Coder" })).toBe("");
    // YouTube: the owner's capitals when it is the same handle (YouTube ignores case).
    expect(channelMention("youtube", { found: "@thespicecoder", profile: "https://youtube.com/@TheSpiceCoder" })).toBe("@TheSpiceCoder");
    expect(channelMention("youtube", { found: "@thespicecoder", profile: "@OldName" })).toBe("@thespicecoder");
    expect(channelMention("youtube", { found: null, profile: "@TheSpiceCoder" })).toBe("@TheSpiceCoder");
    // Facebook and LinkedIn: a name, not a typed @handle.
    expect(channelMention("facebook", { pageName: "The Spice Coder Page", brandName: "The Spice Coder" })).toBe("The Spice Coder Page");
    expect(channelMention("facebook", { pageName: "", brandName: "The Spice Coder" })).toBe("The Spice Coder");
    expect(channelMention("linkedin", { brandName: "The Spice Coder" })).toBe("The Spice Coder");
    expect(pickHandle("", "")).toBe("");
    // Different Instagram accounts that only differ by "_" are not the same.
    expect(pickHandle("@the_spice_coder", "@thespicecoder")).toBe("@the_spice_coder");
  });

  it("rewrites only the brand's own mentions", () => {
    const text = "Save this. Follow @thespicecoder for more.\nWith @other.creator and @The_Spice_Coder! Mail hi@thespicecoder.com #thespicecoder";
    expect(withOwnHandle(text, keys, "@the_spice_coder")).toBe("Save this. Follow @the_spice_coder for more.\nWith @other.creator and @the_spice_coder! Mail hi@thespicecoder.com #thespicecoder");
    expect(withOwnHandle(text, keys, "The Spice Coder")).toBe("Save this. Follow The Spice Coder for more.\nWith @other.creator and The Spice Coder! Mail hi@thespicecoder.com #thespicecoder");
    expect(withOwnHandle("@thespicecoder's tips", keys, "@TheSpiceCoder")).toBe("@TheSpiceCoder's tips");
    expect(withOwnHandle("(@thespicecoder)", keys, "@TheSpiceCoder")).toBe("(@TheSpiceCoder)");
    // Nothing known: the words stay as written.
    expect(withOwnHandle(text, keys, "")).toBe(text);
    expect(withOwnHandle(text, new Set(), "@x")).toBe(text);
    // A link with an @ in its path is not a mention.
    expect(withOwnHandle("youtube.com/@thespicecoder", keys, "@TheSpiceCoder")).toBe("youtube.com/@thespicecoder");
  });
});

describe("sign-off", () => {
  const identity = { ...EMPTY_IDENTITY, signOff: "Follow @the_spice_coder for practical AI tips and honest notes on life abroad." };
  it("is not added when the caption already asks the same way", () => {
    expect(hasSignOff("Tip.\n\nFollow @the_spice_coder for practical AI tips.", identity.signOff)).toBe(true);
    expect(hasSignOff("Tip.\n\nfollow  @the_spice_coder for  practical", identity.signOff)).toBe(true);
    expect(hasSignOff("Tip. Follow @someone_else for practical AI tips.", identity.signOff)).toBe(false);
    expect(withSignOff("Tip.\n\nFollow @the_spice_coder for practical AI tips.", identity)).toBe("Tip.\n\nFollow @the_spice_coder for practical AI tips.");
    expect(withSignOff("Tip.", identity)).toBe(`Tip.\n\n${identity.signOff}`);
    // A short sign-off must be there whole.
    expect(hasSignOff("Follow @x for", "Follow @x for more.")).toBe(false);
  });
});

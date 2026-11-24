import { describe, expect, it } from "vitest";
import { KIT_ASSET_FIELDS, replacedNote, settleChoice, settleKitAssets } from "@/lib/brand-kit/kit-assets";

const OLD_BANNER = "11111111-1111-4111-8111-111111111111";
const NEW_BANNER = "22222222-2222-4222-8222-222222222222";
const LOGO = "33333333-3333-4333-8333-333333333333";
const OTHER_BRAND = "44444444-4444-4444-8444-444444444444";

// The Media library as it is after the covers were kept again: the old banner is gone.
const library = new Set([NEW_BANNER, LOGO]);
const exists = (id: string) => library.has(id);

describe("Brand Kit choices checked before saving", () => {
  it("keeps the kit's current banner when the page still names the one that was replaced", () => {
    // The error the owner saw: the open page sent the deleted banner's id.
    const settled = settleKitAssets({ cover_asset_id: OLD_BANNER, logo_asset_id: LOGO }, { cover_asset_id: NEW_BANNER, logo_asset_id: LOGO }, exists);
    expect(settled.values.cover_asset_id).toBe(NEW_BANNER);
    expect(settled.values.logo_asset_id).toBe(LOGO);
    expect(settled.replaced).toEqual(["cover_asset_id"]);
  });

  it("keeps every choice that still exists, and an empty choice stays empty", () => {
    const settled = settleKitAssets({ cover_asset_id: NEW_BANNER, logo_asset_id: LOGO, watermark_asset_id: null, music_asset_id: "" }, {}, exists);
    expect(settled.values).toEqual({ logo_asset_id: LOGO, watermark_asset_id: null, cover_asset_id: NEW_BANNER, avatar_asset_id: null, music_asset_id: null });
    expect(settled.replaced).toEqual([]);
  });

  it("chooses none when neither the page's choice nor the kit's still exists", () => {
    expect(settleChoice(OLD_BANNER, OLD_BANNER, exists)).toEqual({ value: null, replaced: true });
    // A picture of another brand is never accepted.
    expect(settleChoice(OTHER_BRAND, null, exists)).toEqual({ value: null, replaced: true });
  });

  it("covers every picture and track the form can choose", () => {
    expect(KIT_ASSET_FIELDS).toEqual(["logo_asset_id", "watermark_asset_id", "cover_asset_id", "avatar_asset_id", "music_asset_id"]);
  });

  it("tells the owner in plain words", () => {
    expect(replacedNote([])).toBe("");
    expect(replacedNote(["the cover / banner"])).toBe(" The cover / banner chosen on the page had been replaced while it was open (for example by keeping the channel covers again), so the kit keeps its current one.");
    expect(replacedNote(["the logo", "the cover / banner", "the logo icon"])).toContain("The logo, the cover / banner and the logo icon chosen");
  });
});

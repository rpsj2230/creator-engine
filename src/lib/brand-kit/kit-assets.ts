// The pictures and track the Brand Kit form points at, checked before saving.
//
// The form remembers each choice from when the page was opened. If a picture
// is replaced meanwhile (keeping the channel covers again draws a new banner
// and deletes the old one), a form that was already open still names the
// deleted one, and the database refuses it. So each choice is checked first:
// one that no longer exists, or belongs to another brand, gives way to the
// kit's current choice, or to none. Pure.

export const KIT_ASSET_FIELDS = ["logo_asset_id", "watermark_asset_id", "cover_asset_id", "avatar_asset_id", "music_asset_id"] as const;
export type KitAssetField = (typeof KIT_ASSET_FIELDS)[number];

export const KIT_ASSET_LABEL: Record<KitAssetField, string> = {
  logo_asset_id: "the logo",
  watermark_asset_id: "the watermark",
  cover_asset_id: "the cover / banner",
  avatar_asset_id: "the profile picture",
  music_asset_id: "the music track",
};

type Choice = string | null | undefined;

// One choice: the submitted one if it exists, else the stored one if that
// exists, else none. "replaced" is true when the submitted one could not be kept.
export function settleChoice(submitted: Choice, stored: Choice, exists: (id: string) => boolean): { value: string | null; replaced: boolean } {
  if (!submitted) return { value: null, replaced: false };
  if (exists(submitted)) return { value: submitted, replaced: false };
  return { value: stored && exists(stored) ? stored : null, replaced: true };
}

export function settleKitAssets(submitted: Partial<Record<KitAssetField, Choice>>, stored: Partial<Record<KitAssetField, Choice>>, exists: (id: string) => boolean): { values: Record<KitAssetField, string | null>; replaced: KitAssetField[] } {
  const values = {} as Record<KitAssetField, string | null>;
  const replaced: KitAssetField[] = [];
  for (const field of KIT_ASSET_FIELDS) {
    const settled = settleChoice(submitted[field], stored[field], exists);
    values[field] = settled.value;
    if (settled.replaced) replaced.push(field);
  }
  return { values, replaced };
}

// What the owner is told when a choice could not be kept.
export function replacedNote(fields: string[]): string {
  if (fields.length === 0) return "";
  const names = fields.length === 1 ? fields[0] : `${fields.slice(0, -1).join(", ")} and ${fields[fields.length - 1]}`;
  return ` ${names[0].toUpperCase()}${names.slice(1)} chosen on the page had been replaced while it was open (for example by keeping the channel covers again), so the kit keeps its current one.`;
}

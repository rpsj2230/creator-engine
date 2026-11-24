import type { WatermarkPosition } from "./overlay";

export type BrandKit = {
  brand_id: string;
  logo_asset_id: string | null;
  watermark_asset_id: string | null;
  cover_asset_id: string | null;
  avatar_asset_id: string | null;
  // Background music, mixed low under narration: "none", "auto" (a suitable
  // built-in track per post) or the key of one built-in track.
  music_preset: string;
  // An uploaded audio asset to use instead; it takes priority over the preset.
  music_asset_id: string | null;
  primary_color: string;
  accent_color: string;
  background_color: string;
  text_color: string;
  heading_font: string;
  body_font: string;
  watermark_enabled: boolean;
  watermark_position: WatermarkPosition;
  watermark_opacity: number;
  watermark_scale: number;
  watermark_margin: number;
  tagline: string | null;
  handle: string | null;
  // The wider identity (logo variants, voice, hashtags…); see identity.ts.
  identity?: unknown;
};

// Defaults drawn from The NRI Techie assets: dark navy, cyan accent, white text.
export const DEFAULT_KIT: Omit<BrandKit, "brand_id"> = {
  logo_asset_id: null,
  watermark_asset_id: null,
  cover_asset_id: null,
  avatar_asset_id: null,
  music_preset: "none",
  music_asset_id: null,
  primary_color: "#38bdf8",
  accent_color: "#38bdf8",
  background_color: "#04050c",
  text_color: "#ffffff",
  heading_font: "Inter",
  body_font: "Inter",
  watermark_enabled: true,
  watermark_position: "bottom_right",
  watermark_opacity: 0.85,
  watermark_scale: 0.14,
  watermark_margin: 0.04,
  tagline: "Bridging Innovation Across Borders",
  handle: null,
};

export const BRAND_FONTS = ["Inter", "Poppins", "Montserrat", "Roboto", "Open Sans", "Lato", "Oswald", "Noto Sans", "Work Sans"];

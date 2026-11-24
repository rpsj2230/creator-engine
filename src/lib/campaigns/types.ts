export type CampaignStatus = "planning" | "active" | "paused" | "done" | "archived";
export type AssetKind = "image" | "video" | "audio" | "document" | "text";

export type Campaign = {
  id: string;
  brand_id: string;
  name: string;
  brief: string | null;
  objective: string | null;
  status: CampaignStatus;
  pillar_id: string | null;
  starts_on: string | null;
  ends_on: string | null;
  target_count: number | null;
  color: string | null;
  created_at: string;
  audience?: string | null;
  key_points?: string | null;
  examples?: string | null;
  avoid_notes?: string | null;
  call_to_action?: string | null;
};

export type MediaAsset = {
  id: string;
  brand_id: string;
  kind: AssetKind;
  title: string;
  description: string | null;
  storage_path: string | null;
  storage_target_id: string | null;
  body: string | null;
  mime_type: string | null;
  size_bytes: number | null;
  tags: string[];
  pillar_id: string | null;
  created_at: string;
};

export const CAMPAIGN_STATUS_LABEL: Record<CampaignStatus, string> = {
  planning: "Planning",
  active: "Active",
  paused: "Paused",
  done: "Done",
  archived: "Archived",
};

export const ASSET_KIND_LABEL: Record<AssetKind, string> = {
  image: "Image",
  video: "Video",
  audio: "Audio",
  document: "Document",
  text: "Text",
};

export function kindFromMime(mime: string): AssetKind {
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/")) return "audio";
  return "document";
}

// Twelve colours that are easy to tell apart, in the order they are handed out.
export const CAMPAIGN_PALETTE = ["#3b82f6", "#ef4444", "#22c55e", "#eab308", "#8b5cf6", "#f97316", "#14b8a6", "#ec4899", "#0ea5e9", "#84cc16", "#a855f7", "#64748b"];
const PALETTE = CAMPAIGN_PALETTE;

// A colour for a new campaign that no running campaign has yet (the least
// used one when all twelve are taken). It marks the campaign's posts.
export function distinctColor(used: (string | null | undefined)[]): string {
  const count = (c: string) => used.filter((u) => (u ?? "").toLowerCase() === c.toLowerCase()).length;
  return [...CAMPAIGN_PALETTE].sort((a, b) => count(a) - count(b) || CAMPAIGN_PALETTE.indexOf(a) - CAMPAIGN_PALETTE.indexOf(b))[0];
}

// Distinct colours for a list of campaigns, oldest first; a colour the owner
// chose is kept, and a repeated one is replaced.
export function assignDistinctColors(campaigns: { id: string; color: string | null }[]): Map<string, string> {
  const result = new Map<string, string>();
  const used: string[] = [];
  for (const c of campaigns) {
    const own = c.color && !used.some((u) => u.toLowerCase() === c.color!.toLowerCase()) ? c.color : distinctColor(used);
    result.set(c.id, own);
    used.push(own);
  }
  return result;
}

export function campaignColor(campaign: { color: string | null; id: string }): string {
  if (campaign.color) return campaign.color;
  let hash = 0;
  for (const ch of campaign.id) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return PALETTE[hash % PALETTE.length];
}

export function formatBytes(bytes: number | null): string {
  if (!bytes) return "";
  const units = ["B", "KB", "MB", "GB"];
  let n = bytes;
  let i = 0;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i += 1;
  }
  return `${n.toFixed(n >= 10 || i === 0 ? 0 : 1)} ${units[i]}`;
}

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

const PALETTE = ["#3b82f6", "#8b5cf6", "#ec4899", "#f97316", "#14b8a6", "#eab308", "#06b6d4", "#ef4444"];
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

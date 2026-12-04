// Looks at one post's video the way Instagram will: every stored copy (the
// original and its second copy in the other storage account) is opened from
// the same kind of signed address Instagram is given, and its size, type,
// layout and streams are checked against Instagram's Reel requirements.
// Reads only; publishes and changes nothing. The repository is public, so it
// prints no titles, addresses, bucket names or keys.
//
// Run by .github/workflows/publish-direct.yml with the check_post input.

import { execFileSync } from "node:child_process";
import { coverOf } from "../src/lib/media/system-media";
import { collaboratorPlan, collaboratorsFor } from "../src/lib/social/collaborators";
import { readCollaborators } from "../src/lib/social/collaborators-server";
import { copiesOf } from "../src/lib/storage/mirror";
import { signedAssetUrl } from "../src/lib/storage/fetch";
import { createAdminClient } from "../src/lib/supabase/admin";
import { coverProblems, imageSize, reelProblems, topLevelBoxes, type ProbeSummary } from "../src/lib/social/reel-check-core";

const HEAD_BYTES = 512 * 1024;

type Asset = { id: string; mime_type: string | null; size_bytes: number | null; storage_target_id: string | null; created_at: string };

function probe(url: string): ProbeSummary | string {
  try {
    const out = execFileSync("ffprobe", ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", url], { encoding: "utf8", timeout: 120_000, maxBuffer: 8 * 1024 * 1024 });
    const j = JSON.parse(out) as { format?: Record<string, string>; streams?: Record<string, unknown>[] };
    const v = j.streams?.find((s) => s.codec_type === "video") ?? {};
    const a = j.streams?.find((s) => s.codec_type === "audio") ?? {};
    return {
      container: String(j.format?.format_name ?? ""),
      seconds: Number(j.format?.duration ?? 0),
      bytes: Number(j.format?.size ?? 0),
      bitRate: Number(j.format?.bit_rate ?? 0),
      video: { codec: String(v.codec_name ?? ""), profile: String(v.profile ?? ""), pixFmt: String(v.pix_fmt ?? ""), width: Number(v.width ?? 0), height: Number(v.height ?? 0), fps: String(v.avg_frame_rate ?? ""), bitRate: Number(v.bit_rate ?? 0), fieldOrder: String(v.field_order ?? "") },
      audio: a.codec_name ? { codec: String(a.codec_name), sampleRate: Number(a.sample_rate ?? 0), channels: Number(a.channels ?? 0), bitRate: Number(a.bit_rate ?? 0) } : null,
    };
  } catch (error) {
    return `ffprobe could not read it: ${(error instanceof Error ? error.message : String(error)).split("\n")[0].replace(/https?:\/\/\S+/g, "[address]").slice(0, 200)}`;
  }
}

export async function checkPostVideo(contentId: string): Promise<string[]> {
  const admin = createAdminClient();
  const lines: string[] = [];
  const { data: post } = await admin.from("content_items").select("id, brand_id, pillar_id, format, status, render_status, video_asset_id, voice_seconds").eq("id", contentId).maybeSingle();
  if (!post) return ["No post with that id."];
  const p = post as { brand_id: string; pillar_id: string | null; format: string; status: string; render_status: string | null; video_asset_id: string | null; voice_seconds: number | null };
  lines.push(`Post ${contentId.slice(0, 8)}: format ${p.format}, status ${p.status}, video ${p.render_status ?? "none"}, voice ${p.voice_seconds ?? "?"} s.`);
  // Instagram collaborators invited with the Reel (how many, never who).
  const { data: pillar } = p.pillar_id ? await admin.from("content_pillars").select("parent_id").eq("id", p.pillar_id).maybeSingle() : { data: null };
  const plan = collaboratorPlan(collaboratorsFor(await readCollaborators(admin, p.brand_id), p.pillar_id, (pillar as { parent_id?: string | null } | null)?.parent_id ?? null));
  lines.push(`  Instagram collaborators invited with the Reel: ${plan.instagram.length}.`);
  const { data: jobs } = await admin.from("publish_jobs").select("platform, status, attempts, updated_at").eq("content_id", contentId);
  for (const j of (jobs ?? []) as { platform: string; status: string; attempts: number; updated_at: string }[]) lines.push(`  ${j.platform}: ${j.status} (attempts ${j.attempts}, ${j.updated_at.slice(0, 16)} UTC)`);
  if (!p.video_asset_id) return [...lines, "The post has no video file."];

  const { data: targets } = await admin.from("storage_targets").select("id, provider, enabled");
  const targetOf = new Map(((targets ?? []) as { id: string; provider: string; enabled: boolean }[]).map((t, i) => [t.id, `${t.provider} account ${i + 1}${t.enabled ? "" : " (switched off)"}`]));
  const copies = await copiesOf(admin, p.video_asset_id);
  lines.push(`Video copies: ${copies.length}.`);
  for (const [index, copyId] of copies.entries()) {
    const { data: row } = await admin.from("media_assets").select("id, mime_type, size_bytes, storage_target_id, created_at").eq("id", copyId).maybeSingle();
    const asset = row as Asset | null;
    const name = index === 0 ? "original" : `second copy ${index}`;
    if (!asset) {
      lines.push(`- ${name}: its record is missing.`);
      continue;
    }
    lines.push(`- ${name}: on ${asset.storage_target_id ? (targetOf.get(asset.storage_target_id) ?? "an unknown storage") : "Supabase storage"}, recorded ${asset.created_at.slice(0, 16)} UTC, type ${asset.mime_type ?? "none"}, ${asset.size_bytes ? `${(asset.size_bytes / 1e6).toFixed(1)} MB` : "size not recorded"}.`);
    const url = await signedAssetUrl(admin, copyId).catch(() => null);
    if (!url) {
      lines.push("  No address could be made for it.");
      continue;
    }
    let head: Response;
    try {
      head = await fetch(url, { headers: { Range: `bytes=0-${HEAD_BYTES - 1}` }, signal: AbortSignal.timeout(30_000) });
    } catch (error) {
      lines.push(`  Opening it failed: ${error instanceof Error ? error.message : "no answer"}.`);
      continue;
    }
    const total = head.headers.get("content-range")?.split("/")[1] ?? head.headers.get("content-length") ?? "?";
    lines.push(`  Address answers HTTP ${head.status}, served as "${head.headers.get("content-type") ?? "no type"}", ${total === "?" ? "size unknown" : `${(Number(total) / 1e6).toFixed(1)} MB`} in storage.`);
    if (head.status >= 400) {
      lines.push(`  Storage says: ${(await head.text()).replace(/https?:\/\/\S+/g, "[address]").replace(/\s+/g, " ").slice(0, 200)}`);
      continue;
    }
    const bytes = new Uint8Array(await head.arrayBuffer());
    const boxes = topLevelBoxes(bytes);
    lines.push(`  File layout starts: ${boxes.map((b) => b.type).join(", ") || "unreadable"}${bytes.length >= 4 && new TextDecoder("latin1").decode(bytes).includes("elst") ? " (has an edit list)" : ""}.`);
    const summary = probe(url);
    if (typeof summary === "string") {
      lines.push(`  ${summary}`);
      continue;
    }
    lines.push(`  ${summary.seconds.toFixed(1)} s, ${summary.video.codec} ${summary.video.profile} ${summary.video.pixFmt} ${summary.video.width}x${summary.video.height} at ${summary.video.fps} fps, ${(summary.bitRate / 1e6).toFixed(2)} Mbit/s; sound ${summary.audio ? `${summary.audio.codec} ${summary.audio.sampleRate} Hz ${summary.audio.channels} ch ${Math.round(summary.audio.bitRate / 1000)} kbit/s` : "none"}.`);
    const problems = reelProblems(summary, boxes);
    lines.push(problems.length === 0 ? "  Meets Instagram's Reel requirements." : `  Does not meet Instagram's Reel requirements: ${problems.join("; ")}.`);
  }

  // The cover Instagram is given with the Reel (cover_url): Instagram fetches
  // it like the video, and a cover it cannot use fails the whole upload.
  const { data: covers } = await admin.from("media_assets").select("id, mime_type, size_bytes, created_at").contains("tags", [coverOf(contentId)]).order("created_at", { ascending: false }).limit(3);
  const coverRows = (covers ?? []) as { id: string; mime_type: string | null; size_bytes: number | null; created_at: string }[];
  lines.push(coverRows.length === 0 ? "Cover: none recorded (the Reel goes without one)." : `Cover records: ${coverRows.length} (the newest is used).`);
  const cover = coverRows[0];
  if (cover) {
    lines.push(`- newest cover: recorded ${cover.created_at.slice(0, 16)} UTC, type ${cover.mime_type ?? "none"}, ${cover.size_bytes ? `${(cover.size_bytes / 1e6).toFixed(2)} MB` : "size not recorded"}.`);
    const url = await signedAssetUrl(admin, cover.id).catch(() => null);
    if (!url) lines.push("  No address could be made for it.");
    else {
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
        const bytes = new Uint8Array(await res.arrayBuffer());
        lines.push(`  Address answers HTTP ${res.status}, served as "${res.headers.get("content-type") ?? "no type"}", ${(bytes.length / 1e6).toFixed(2)} MB.`);
        if (res.status < 400) {
          const size = imageSize(bytes);
          lines.push(`  Image: ${size ? `${size.format} ${size.width}x${size.height}` : "format not recognised"}.`);
          const problems = coverProblems(size, bytes.length);
          lines.push(problems.length === 0 ? "  Meets Instagram's cover requirements." : `  Does not meet Instagram's cover requirements: ${problems.join("; ")}.`);
        } else lines.push(`  Storage says: ${new TextDecoder().decode(bytes).replace(/https?:\/\/\S+/g, "[address]").replace(/\s+/g, " ").slice(0, 200)}`);
      } catch (error) {
        lines.push(`  Opening it failed: ${error instanceof Error ? error.message : "no answer"}.`);
      }
    }
  }
  return lines;
}

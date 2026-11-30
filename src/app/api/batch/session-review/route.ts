import { NextResponse, type NextRequest } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";

// TEMPORARY (removed once used): records the critic, fact-checker and
// brand-editor reviews done in the build session for the AI Decoded scripts
// written there (the app's own reviewers could not run: Claude off, free
// models timing out), with the same reviewers' instructions and the post's
// brief. Each review is labelled with who did it, and the post's quality
// note says how it was written and reviewed.
type Review = { reviewer: "critic" | "fact_checker" | "brand_editor"; score: number | null; breakdown?: Record<string, number>; issues: string[]; blocking: boolean };

export async function POST(request: NextRequest) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!adminConfigured()) return NextResponse.json({ error: "SUPABASE_SECRET_KEY is not set" }, { status: 503 });
  const body = (await request.json().catch(() => null)) as { postId?: string; attempt?: number; reviews?: Review[]; score?: number; blocking?: boolean; summary?: string; versionNote?: string; sources?: { title: string; url: string; date: string | null }[]; fixWorkerNotes?: boolean } | null;
  if (!body?.postId || !/^[0-9a-f-]{36}$/i.test(body.postId) || !Array.isArray(body.reviews)) return NextResponse.json({ error: "postId and reviews are required" }, { status: 400 });
  const admin = createAdminClient();
  const { data: post } = await admin.from("content_items").select("id, brand_id, status").eq("id", body.postId).maybeSingle();
  if (!post) return NextResponse.json({ error: "Post not found" }, { status: 404 });
  const row = post as { id: string; brand_id: string; status: string };
  const model = "Claude, in the build session (the app's reviewer instructions and this post's brief)";
  const { error } = await admin.from("content_reviews").insert(
    body.reviews.map((r) => ({ content_id: row.id, brand_id: row.brand_id, attempt: body.attempt ?? 1, reviewer: r.reviewer, model, score: r.score, breakdown: r.breakdown ?? {}, issues: r.issues.slice(0, 30), blocking: r.blocking })),
  );
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const update: Record<string, unknown> = {};
  if (typeof body.score === "number") update.quality_score = Math.max(0, Math.min(100, Math.round(body.score)));
  if (typeof body.blocking === "boolean") update.quality_blocked = body.blocking;
  if (typeof body.summary === "string") update.quality_summary = body.summary.slice(0, 1500);
  // The official pages the episode's claims rest on (checked in the session).
  if (Array.isArray(body.sources)) update.sources = body.sources.filter((x) => x && typeof x.url === "string" && /^https:\/\//.test(x.url)).slice(0, 10);
  if (Object.keys(update).length) await admin.from("content_items").update(update).eq("id", row.id);
  // Versions imported earlier under the GitHub worker's label were written
  // in the session: their note says so.
  if (body.fixWorkerNotes === true) {
    await admin.from("content_versions").update({ note: "Written in the build session (Claude) from the post's brief" }).eq("content_id", row.id).eq("note", "Written by the open model on the GitHub worker");
  }
  if (typeof body.versionNote === "string") {
    const { data: last } = await admin.from("content_versions").select("id").eq("content_id", row.id).order("version", { ascending: false }).limit(1);
    const id = (last?.[0] as { id?: string } | undefined)?.id;
    if (id) await admin.from("content_versions").update({ note: body.versionNote.slice(0, 300) }).eq("id", id);
  }
  return NextResponse.json({ ok: true, status: row.status, saved: body.reviews.length });
}

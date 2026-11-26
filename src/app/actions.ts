"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { ACTIVE_BRAND_COOKIE, canEdit, getActiveBrand, getUser } from "@/lib/brand";
import { BRAND_TEMPLATES } from "@/lib/templates";
import { buildConstitutionProposal } from "@/lib/constitution";
import { signUpOpen } from "@/lib/first-run";
import type {
  BrandDocument,
  DiscoveryAnswer,
  DiscoveryQuestion,
  DocumentContent,
  Pillar,
} from "@/lib/types";

function fail(path: string, message: string): never {
  redirect(`${path}?error=${encodeURIComponent(message)}`);
}

function done(path: string, message: string): never {
  redirect(`${path}?notice=${encodeURIComponent(message)}`);
}

// ------------------------------------------------------------------ auth
const credentials = z.object({
  email: z.string().trim().email("Enter a valid email address."),
  password: z.string().min(8, "Password must be at least 8 characters."),
});

export async function signIn(formData: FormData) {
  const parsed = credentials.safeParse(Object.fromEntries(formData));
  if (!parsed.success) fail("/login", parsed.error.issues[0].message);
  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword(parsed.data);
  if (error) fail("/login", error.message);
  redirect("/");
}

export async function signUp(formData: FormData) {
  const parsed = credentials.safeParse(Object.fromEntries(formData));
  if (!parsed.success) fail("/login", parsed.error.issues[0].message);
  if (!(await signUpOpen())) fail("/login", "Sign-up is closed. This app already has its owner account.");
  const origin = (await headers()).get("origin") ?? "";
  const supabase = await createClient();
  const { data, error } = await supabase.auth.signUp({
    ...parsed.data,
    options: { emailRedirectTo: `${origin}/auth/callback` },
  });
  if (error) fail("/login", error.message);
  if (data.session) redirect("/");
  done("/login", "Check your email and open the confirmation link to finish signing up.");
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}

// ------------------------------------------------------------------ brands
const brandInput = z.object({
  name: z.string().trim().min(2, "Give the brand a name.").max(80),
  description: z.string().trim().max(500).optional(),
  primary_language: z.string().trim().min(2).max(20),
  template: z.string(),
});

function slugify(value: string) {
  return value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50);
}

export async function createBrand(formData: FormData) {
  const parsed = brandInput.safeParse(Object.fromEntries(formData));
  if (!parsed.success) fail("/brands/new", parsed.error.issues[0].message);
  const input = parsed.data;
  const user = await getUser();
  const supabase = await createClient();

  const base = slugify(input.name) || "brand";
  const slug = `${base}-${Math.random().toString(36).slice(2, 6)}`;
  const { data: brand, error } = await supabase
    .from("brands")
    .insert({
      name: input.name,
      slug,
      description: input.description || null,
      primary_language: input.primary_language,
      languages: [input.primary_language],
      created_by: user.id,
    })
    .select("id")
    .single();
  if (error || !brand) fail("/brands/new", error?.message ?? "Could not create the brand.");

  const template = BRAND_TEMPLATES.find((t) => t.id === input.template);
  for (const [index, pillar] of (template?.pillars ?? []).entries()) {
    const { data: parent, error: parentError } = await supabase
      .from("content_pillars")
      .insert({
        brand_id: brand.id,
        name: pillar.name,
        slug: pillar.slug,
        description: pillar.description,
        target_share: pillar.share,
        sort_order: index,
        provenance: "recommendation_pending",
        status: "proposed",
      })
      .select("id")
      .single();
    if (parentError || !parent) fail("/brands/new", parentError?.message ?? "Could not add pillars.");
    const { error: childError } = await supabase.from("content_pillars").insert(
      pillar.children.map((child, childIndex) => ({
        brand_id: brand.id,
        parent_id: parent.id,
        name: child.name,
        slug: child.slug,
        target_share: child.share,
        sort_order: childIndex,
        provenance: "recommendation_pending",
        status: "proposed",
      })),
    );
    if (childError) fail("/brands/new", childError.message);
  }

  await supabase.from("notifications").insert({
    brand_id: brand.id,
    type: "discovery",
    title: "Start Brand Discovery",
    body: "Answer the guided questions so a Brand Constitution can be proposed for your approval.",
    link: "/discovery",
  });
  await supabase.from("audit_logs").insert({
    brand_id: brand.id,
    actor_id: user.id,
    action: "brand.created",
    entity_type: "brand",
    entity_id: brand.id,
    details: { template: template?.id ?? "blank" },
  });

  (await cookies()).set(ACTIVE_BRAND_COOKIE, brand.id, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
  });
  redirect("/discovery");
}

export async function switchBrand(formData: FormData) {
  const id = z.string().uuid().safeParse(formData.get("brand_id"));
  if (id.success) {
    (await cookies()).set(ACTIVE_BRAND_COOKIE, id.data, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 24 * 365,
    });
  }
  revalidatePath("/", "layout");
  redirect("/");
}

// ------------------------------------------------------------------ discovery
// Answers to these questions are also kept in the Personal Knowledge Library
// so agents can draw on them without re-reading the questionnaire.
const KNOWLEDGE_FROM_DISCOVERY: Record<string, { kind: string; title: string }> = {
  personal_stories: { kind: "experience", title: "Experiences the brand can draw on" },
  strong_opinions: { kind: "opinion", title: "Strongly held opinions" },
};

export async function saveDiscoveryStage(formData: FormData) {
  const stageOrder = Number(formData.get("stage_order"));
  const path = `/discovery/${stageOrder}`;
  const intent = formData.get("intent") === "skip" ? "skip" : "save";
  const brand = await getActiveBrand();
  if (!canEdit(brand.role)) fail(path, "You do not have permission to edit this brand.");
  const user = await getUser();
  const supabase = await createClient();

  const { data: questions, error } = await supabase
    .from("discovery_questions")
    .select("id, key, answer_type")
    .eq("stage_order", stageOrder)
    .eq("active", true)
    .or(`brand_id.is.null,brand_id.eq.${brand.id}`);
  if (error) fail(path, error.message);

  for (const question of questions ?? []) {
    const field = `q_${question.id}`;
    const value =
      question.answer_type === "multi_choice"
        ? formData.getAll(field).map(String).filter(Boolean)
        : String(formData.get(field) ?? "").trim();
    const hasValue = Array.isArray(value) ? value.length > 0 : value.length > 0;

    if (hasValue) {
      const { error: upsertError } = await supabase.from("discovery_answers").upsert(
        { brand_id: brand.id, question_id: question.id, status: "answered", answer: value, answered_by: user.id },
        { onConflict: "brand_id,question_id" },
      );
      if (upsertError) fail(path, upsertError.message);

      const knowledge = KNOWLEDGE_FROM_DISCOVERY[question.key];
      if (knowledge && typeof value === "string") {
        const tag = `discovery:${question.key}`;
        const { data: existing } = await supabase
          .from("personal_knowledge")
          .select("id")
          .eq("brand_id", brand.id)
          .contains("tags", [tag])
          .maybeSingle();
        if (existing) {
          await supabase.from("personal_knowledge").update({ body: value }).eq("id", existing.id);
        } else {
          await supabase.from("personal_knowledge").insert({
            brand_id: brand.id,
            kind: knowledge.kind,
            title: knowledge.title,
            body: value,
            tags: [tag],
            provenance: "owner_confirmed",
            verified: true,
            created_by: user.id,
          });
        }
      }
    } else if (intent === "skip") {
      const { error: skipError } = await supabase.from("discovery_answers").upsert(
        { brand_id: brand.id, question_id: question.id, status: "skipped", answer: null, answered_by: user.id },
        { onConflict: "brand_id,question_id" },
      );
      if (skipError) fail(path, skipError.message);
    } else {
      // A cleared answer goes back to "not answered yet".
      await supabase.from("discovery_answers").delete().eq("brand_id", brand.id).eq("question_id", question.id);
    }
  }

  revalidatePath("/", "layout");
  const { data: next } = await supabase
    .from("discovery_questions")
    .select("stage_order")
    .gt("stage_order", stageOrder)
    .eq("active", true)
    .or(`brand_id.is.null,brand_id.eq.${brand.id}`)
    .order("stage_order")
    .limit(1);
  redirect(next && next.length > 0 ? `/discovery/${next[0].stage_order}` : "/discovery?notice=All%20stages%20visited.");
}

// ------------------------------------------------------------------ constitution
export async function generateConstitution() {
  const brand = await getActiveBrand();
  if (!canEdit(brand.role)) fail("/brain", "You do not have permission to edit this brand.");
  const user = await getUser();
  const supabase = await createClient();

  const [questions, answers, pillars, documents] = await Promise.all([
    supabase.from("discovery_questions").select("*").eq("active", true).or(`brand_id.is.null,brand_id.eq.${brand.id}`),
    supabase.from("discovery_answers").select("question_id, status, answer").eq("brand_id", brand.id),
    supabase.from("content_pillars").select("*").eq("brand_id", brand.id),
    supabase.from("brand_documents").select("id, version, status").eq("brand_id", brand.id).eq("kind", "constitution"),
  ]);
  const firstError = questions.error ?? answers.error ?? pillars.error ?? documents.error;
  if (firstError) fail("/brain", firstError.message);

  const content = buildConstitutionProposal(
    (questions.data ?? []) as DiscoveryQuestion[],
    (answers.data ?? []) as DiscoveryAnswer[],
    (pillars.data ?? []) as Pillar[],
  );
  if (content.sections.length === 0) {
    fail("/brain", "Answer at least a few Brand Discovery questions before generating a proposal.");
  }

  const existing = documents.data ?? [];
  const pending = existing.find((d) => d.status === "draft" || d.status === "proposed");
  if (pending) {
    const { error } = await supabase
      .from("brand_documents")
      .update({ content, status: "proposed", source: "brand_discovery" })
      .eq("id", pending.id);
    if (error) fail("/brain", error.message);
  } else {
    const version = existing.reduce((max, d) => Math.max(max, d.version), 0) + 1;
    const { error } = await supabase.from("brand_documents").insert({
      brand_id: brand.id,
      kind: "constitution",
      version,
      status: "proposed",
      content,
      source: "brand_discovery",
      created_by: user.id,
    });
    if (error) fail("/brain", error.message);
  }

  await supabase.from("notifications").insert({
    brand_id: brand.id,
    type: "approval",
    severity: "warning",
    title: "Brand Constitution proposal is ready for review",
    body: "Review, edit and approve it. It becomes authoritative only after your approval.",
    link: "/brain",
  });
  revalidatePath("/", "layout");
  done("/brain", "Proposal generated from your Brand Discovery answers.");
}

export async function saveConstitutionDraft(formData: FormData) {
  const brand = await getActiveBrand();
  if (!canEdit(brand.role)) fail("/brain", "You do not have permission to edit this brand.");
  const supabase = await createClient();
  const id = String(formData.get("document_id"));

  const { data: doc, error } = await supabase
    .from("brand_documents")
    .select("id, status, content")
    .eq("id", id)
    .eq("brand_id", brand.id)
    .single();
  if (error || !doc) fail("/brain", error?.message ?? "Document not found.");
  if (doc.status !== "draft" && doc.status !== "proposed") {
    fail("/brain", "Approved versions cannot be edited. Generate a new proposal instead.");
  }

  const current = doc.content as DocumentContent;
  const sections = current.sections
    .map((section) => {
      const body = String(formData.get(`section_${section.key}`) ?? section.body).trim();
      // A section the owner rewrote is, by definition, confirmed by the owner.
      return body === section.body ? section : { ...section, body, provenance: "owner_confirmed" as const };
    })
    .filter((section) => section.body.length > 0);

  const { error: updateError } = await supabase
    .from("brand_documents")
    .update({ content: { ...current, sections } })
    .eq("id", id);
  if (updateError) fail("/brain", updateError.message);
  revalidatePath("/brain");
  done("/brain", "Changes saved.");
}

export async function approveConstitution(formData: FormData) {
  const brand = await getActiveBrand();
  if (brand.role !== "owner") fail("/brain", "Only the brand owner can approve the Brand Constitution.");
  const user = await getUser();
  const supabase = await createClient();
  const id = String(formData.get("document_id"));

  const { data, error } = await supabase.rpc("approve_brand_document", {
    p_document: id,
    p_reason: String(formData.get("reason") ?? "").trim() || null,
  });
  if (error) fail("/brain", error.message);
  const approved = data as BrandDocument;

  await supabase.from("audit_logs").insert({
    brand_id: brand.id,
    actor_id: user.id,
    action: "brand_document.approved",
    entity_type: "brand_document",
    entity_id: approved.id,
    details: { kind: approved.kind, version: approved.version },
  });
  await supabase.from("notifications").insert({
    brand_id: brand.id,
    type: "approval",
    title: `Brand Constitution version ${approved.version} is now active`,
    link: "/brain",
  });
  revalidatePath("/", "layout");
  done("/brain", `Version ${approved.version} approved and active.`);
}

// ------------------------------------------------------------------ pillars
export async function savePillarShares(formData: FormData) {
  const path = "/brain/pillars";
  const brand = await getActiveBrand();
  if (!canEdit(brand.role)) fail(path, "You do not have permission to edit this brand.");
  const user = await getUser();
  const supabase = await createClient();

  const { data, error } = await supabase.from("content_pillars").select("*").eq("brand_id", brand.id);
  if (error) fail(path, error.message);
  const pillars = (data ?? []) as Pillar[];

  const next = new Map<string, number>();
  for (const pillar of pillars) {
    const raw = Number(formData.get(`share_${pillar.id}`));
    if (!Number.isFinite(raw) || raw < 0 || raw > 100) fail(path, `Enter a share between 0 and 100 for ${pillar.name}.`);
    next.set(pillar.id, Math.round(raw * 100) / 100);
  }

  const top = pillars.filter((p) => !p.parent_id);
  const total = top.reduce((sum, p) => sum + next.get(p.id)!, 0);
  if (Math.abs(total - 100) > 0.01) fail(path, `Top-level pillars must add up to 100%. They add up to ${total}%.`);
  for (const parent of top) {
    const children = pillars.filter((p) => p.parent_id === parent.id);
    if (children.length === 0) continue;
    const childTotal = children.reduce((sum, p) => sum + next.get(p.id)!, 0);
    if (Math.abs(childTotal - next.get(parent.id)!) > 0.01) {
      fail(path, `Sub-pillars of ${parent.name} must add up to ${next.get(parent.id)}%. They add up to ${childTotal}%.`);
    }
  }

  // An owner's edit is an explicit decision; an editor's edit is a proposal.
  const isOwner = brand.role === "owner";
  let changed = 0;
  for (const pillar of pillars) {
    const share = next.get(pillar.id)!;
    if (share === Number(pillar.target_share)) continue;
    changed += 1;
    const { error: updateError } = await supabase
      .from("content_pillars")
      .update({
        target_share: share,
        status: isOwner ? "approved" : "proposed",
        provenance: isOwner ? "approved_decision" : "recommendation_pending",
      })
      .eq("id", pillar.id);
    if (updateError) fail(path, updateError.message);
    await supabase.from("memory_changes").insert({
      brand_id: brand.id,
      entity_type: "content_pillar",
      entity_id: pillar.id,
      field: "target_share",
      previous_value: { name: pillar.name, share: Number(pillar.target_share) },
      new_value: { name: pillar.name, share },
      source: isOwner ? "owner_edit" : "editor_proposal",
      approval_status: isOwner ? "approved" : "proposed",
      changed_by: user.id,
      approved_by: isOwner ? user.id : null,
    });
  }
  revalidatePath("/", "layout");
  done(path, changed === 0 ? "No changes to save." : `Updated ${changed} pillar share${changed === 1 ? "" : "s"}.`);
}

// ------------------------------------------------------------------ knowledge
const knowledgeInput = z.object({
  kind: z.enum(["experience", "opinion", "story", "fact", "preference", "boundary"]),
  title: z.string().trim().min(3, "Give the item a short title.").max(120),
  body: z.string().trim().min(10, "Add a little more detail.").max(5000),
});

export async function addKnowledge(formData: FormData) {
  const path = "/brain/knowledge";
  const parsed = knowledgeInput.safeParse(Object.fromEntries(formData));
  if (!parsed.success) fail(path, parsed.error.issues[0].message);
  const brand = await getActiveBrand();
  if (!canEdit(brand.role)) fail(path, "You do not have permission to edit this brand.");
  const user = await getUser();
  const supabase = await createClient();
  const { error } = await supabase.from("personal_knowledge").insert({
    brand_id: brand.id,
    ...parsed.data,
    provenance: "owner_confirmed",
    // Only the owner can vouch for a personal experience.
    verified: brand.role === "owner",
    created_by: user.id,
  });
  if (error) fail(path, error.message);
  revalidatePath(path);
  done(path, "Added to the Personal Knowledge Library.");
}

// The owner confirms an item drafted from what they told the system (and may
// correct it first). Only confirmed items are given to the writer.
const knowledgeEdit = z.object({
  id: z.string().uuid(),
  title: z.string().trim().min(3, "Give the item a short title.").max(120).optional(),
  body: z.string().trim().min(10, "Add a little more detail.").max(5000).optional(),
});

export async function confirmKnowledge(formData: FormData) {
  const path = "/brain/knowledge";
  const parsed = knowledgeEdit.safeParse({ id: formData.get("id"), title: formData.get("title") ?? undefined, body: formData.get("body") ?? undefined });
  if (!parsed.success) fail(path, parsed.error.issues[0].message);
  const brand = await getActiveBrand();
  if (brand.role !== "owner") fail(path, "Only the brand owner can vouch for personal knowledge.");
  const supabase = await createClient();
  const { id, ...words } = parsed.data;
  const { error } = await supabase
    .from("personal_knowledge")
    .update({ ...words, verified: true, provenance: "owner_confirmed", updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("brand_id", brand.id);
  if (error) fail(path, error.message);
  // Edited words may change its topics: it is tagged again in the background.
  if (words.title !== undefined || words.body !== undefined) {
    const { data: row } = await supabase.from("personal_knowledge").select("tags").eq("id", id).maybeSingle();
    const { afterWordsChanged } = await import("@/lib/knowledge/topics");
    await supabase.from("personal_knowledge").update({ tags: afterWordsChanged((row?.tags ?? []) as string[]) }).eq("id", id).eq("brand_id", brand.id);
    const { clearFingerprint } = await import("@/lib/knowledge/facts");
    await clearFingerprint(supabase, [id]);
  }
  revalidatePath(path);
  done(path, "Confirmed. The writer may now use it.");
}

// Pins a fact to the core profile (sent with every post once there are many
// facts), or takes it off.
export async function toggleCoreKnowledge(formData: FormData) {
  const path = "/brain/knowledge";
  const id = String(formData.get("id") ?? "");
  const brand = await getActiveBrand();
  if (brand.role !== "owner") fail(path, "Only the brand owner can change the core profile.");
  const supabase = await createClient();
  const { data: row } = await supabase.from("personal_knowledge").select("tags").eq("id", id).eq("brand_id", brand.id).maybeSingle();
  if (!row) fail(path, "Fact not found.");
  const { CORE_TAG } = await import("@/lib/knowledge/topics");
  const tags = (row.tags ?? []) as string[];
  const pinned = tags.includes(CORE_TAG);
  const { error } = await supabase.from("personal_knowledge").update({ tags: pinned ? tags.filter((t) => t !== CORE_TAG) : [...tags, CORE_TAG] }).eq("id", id).eq("brand_id", brand.id);
  if (error) fail(path, error.message);
  revalidatePath(path);
  done(path, pinned ? "Taken off your core profile." : "Added to your core profile: every post will have it.");
}

export async function confirmAllKnowledge() {
  const path = "/brain/knowledge";
  const brand = await getActiveBrand();
  if (brand.role !== "owner") fail(path, "Only the brand owner can vouch for personal knowledge.");
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("personal_knowledge")
    .update({ verified: true, provenance: "owner_confirmed", updated_at: new Date().toISOString() })
    .eq("brand_id", brand.id)
    .eq("verified", false)
    .select("id");
  if (error) fail(path, error.message);
  revalidatePath(path);
  done(path, `Confirmed ${data?.length ?? 0} item${data?.length === 1 ? "" : "s"}. The writer may now use them.`);
}

export async function deleteKnowledge(formData: FormData) {
  const path = "/brain/knowledge";
  const brand = await getActiveBrand();
  if (!canEdit(brand.role)) fail(path, "You do not have permission to edit this brand.");
  const supabase = await createClient();
  const { error } = await supabase
    .from("personal_knowledge")
    .delete()
    .eq("id", String(formData.get("id")))
    .eq("brand_id", brand.id);
  if (error) fail(path, error.message);
  revalidatePath(path);
  done(path, "Item removed.");
}

// ------------------------------------------------------------------ notifications
// "Mark as read" on one tab of Notifications: the alerts, or the activity.
export async function markNotificationsRead(formData?: FormData) {
  const brand = await getActiveBrand();
  const supabase = await createClient();
  const scope = String(formData?.get("scope") ?? "all");
  const { ALERT_FILTER, isAlert } = await import("@/lib/alerts");
  const now = new Date().toISOString();
  if (scope === "alerts") {
    await supabase.from("notifications").update({ read_at: now }).eq("brand_id", brand.id).is("read_at", null).or(ALERT_FILTER);
  } else if (scope === "activity") {
    const { data } = await supabase.from("notifications").select("id, type, severity, title").eq("brand_id", brand.id).is("read_at", null).limit(2000);
    const ids = ((data ?? []) as { id: string; type: string; severity: string; title: string }[]).filter((n) => !isAlert(n)).map((n) => n.id);
    for (let i = 0; i < ids.length; i += 200) await supabase.from("notifications").update({ read_at: now }).in("id", ids.slice(i, i + 200));
  } else {
    await supabase.from("notifications").update({ read_at: now }).eq("brand_id", brand.id).is("read_at", null);
  }
  revalidatePath("/", "layout");
  redirect(scope === "activity" ? "/notifications?tab=activity" : "/notifications");
}

// ---------------------------------------------------------- possible duplicates
// Merges one proposed group, with the merged words as the owner left them.
export async function mergeKnowledgeGroup(formData: FormData) {
  const path = "/brain/knowledge";
  const brand = await getActiveBrand();
  if (brand.role !== "owner") fail(path, "Only the brand owner can merge personal facts.");
  const user = await getUser();
  const keep = String(formData.get("keep") ?? "");
  let remove: string[] = [];
  try {
    remove = (JSON.parse(String(formData.get("remove") ?? "[]")) as unknown[]).filter((v): v is string => typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v));
  } catch {
    remove = [];
  }
  const title = String(formData.get("title") ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
  const body = String(formData.get("body") ?? "").trim().slice(0, 5000);
  if (!/^[0-9a-f-]{36}$/i.test(keep) || remove.length === 0) fail(path, "That suggestion is no longer valid.");
  if (title.length < 3 || body.length < 3) fail(path, "Give the merged fact a title and some words.");
  const supabase = await createClient();
  const { mergeGroup } = await import("@/lib/knowledge/merge");
  const result = await mergeGroup(supabase, brand.id, user.id, { keep, remove }, { title, body });
  revalidatePath(path);
  if (!result.ok) fail(path, result.message);
  done(path, result.message);
}

export async function dismissKnowledgeGroup(formData: FormData) {
  const path = "/brain/knowledge";
  const brand = await getActiveBrand();
  if (brand.role !== "owner") fail(path, "Only the brand owner can do this.");
  const user = await getUser();
  let ids: string[] = [];
  try {
    ids = (JSON.parse(String(formData.get("ids") ?? "[]")) as unknown[]).filter((v): v is string => typeof v === "string");
  } catch {
    ids = [];
  }
  const supabase = await createClient();
  const { dismissGroup } = await import("@/lib/knowledge/merge");
  await dismissGroup(supabase, brand.id, user.id, ids);
  revalidatePath(path);
  done(path, "Noted: these are kept as separate facts and will not be suggested again.");
}

// Looks for possible duplicates now, in the background.
export async function findDuplicatesAction() {
  const path = "/brain/knowledge";
  const brand = await getActiveBrand();
  if (brand.role !== "owner") fail(path, "Only the brand owner can do this.");
  const user = await getUser();
  const { after } = await import("next/server");
  after(async () => {
    const { createAdminClient } = await import("@/lib/supabase/admin");
    const { suggestDuplicates } = await import("@/lib/knowledge/merge");
    await suggestDuplicates(createAdminClient(), brand.id, user.id, Date.now() + 270_000).catch(() => 0);
  });
  done(path, "Looking for possible duplicates. This takes a minute or two; reload the page to see them.");
}

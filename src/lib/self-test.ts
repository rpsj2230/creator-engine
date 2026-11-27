import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createLibraryPost } from "./content/library-draft";
import { loadPlaybook } from "./content/playbook-load";
import type { Exemplar } from "./content/templates";
import { createFootagePost } from "./media/footage-post";
import { uploadGenerated } from "./storage";
import { appBase } from "./worker-dispatch-core";

export type SelfTest = {
  created: { title: string; format: string; contentId: string }[];
  // Why a part of the test was not started, in plain words.
  notes: string[];
};

// The start-to-end test: makes one real video post and one real carousel from
// the built-in library, which needs no AI model, and edits a sample raw take. Each is then voiced, built
// and drawn by the same workers as any other post, so when both arrive with
// the brand's watermark the whole production line is proven. The posts wait
// for approval like any other and are never published by the test.
export async function startSelfTest(admin: SupabaseClient, brand: { id: string; created_by: string; primary_language?: string | null }): Promise<SelfTest> {
  const library = (await loadPlaybook(admin, brand.id)).library;
  const { data: mine } = await admin.from("content_items").select("title").eq("brand_id", brand.id).limit(2000);
  const used = new Set(((mine ?? []) as { title: string }[]).map((r) => r.title));
  const hindi = /^hi/i.test(String(brand.primary_language ?? ""));
  // The brand's main language first, so the test looks like a normal post.
  const pick = (format: Exemplar["format"]): Exemplar | undefined => {
    const free = library.filter((p) => p.format === format && !used.has(p.title));
    return free.find((p) => (p.language === "Hindi") === hindi) ?? free[0];
  };

  const result: SelfTest = { created: [], notes: [] };
  for (const [format, name] of [["short_video", "video"], ["carousel", "carousel"]] as const) {
    const post = pick(format);
    if (!post) {
      result.notes.push(`Every ready-made ${name} post is already in your content, so no new ${name} was made. Open one of them in Posts to see its result.`);
      continue;
    }
    const made = await createLibraryPost(admin, { brandId: brand.id, userId: brand.created_by, post });
    if (!made.ok) result.notes.push(`The test ${name} could not be created: ${made.error}`);
    else result.created.push({ title: post.title, format, contentId: made.contentId });
  }

  // Third part: edit raw footage. Two sample recordings ship with the app: a
  // raw take (a synthetic voice with a false start, a repeated sentence, an
  // aside and long pauses), and footage without speech (four different shots),
  // which is watched and narrated. Each is put in the library and handed to
  // the footage editor.
  const samples = [
    { file: "raw-take.mp4", title: "Sample raw take (start-to-end test)", about: "A sample recording used by the start-to-end test: a synthetic voice with a false start, a repeated sentence, an aside and long pauses. Safe to delete.", context: "" },
    // No speech, so it is narrated: an AI model looks at each shot and a
    // voiceover is written from that and from this note. The shots are only
    // coloured test patterns, so the note says what the words should be about.
    {
      file: "raw-silent.mp4",
      title: "Sample footage without speech (start-to-end test)",
      about: "Sample footage used by the start-to-end test: four different shots and no speech. Safe to delete.",
      context: "This is test footage of coloured patterns, used only to check that the system can watch a silent video and narrate it. Write a short, friendly voiceover that says this is a test of the automatic video editor and that real footage will go here.",
    },
  ];
  for (const sample of samples) {
    try {
      const { data: before } = await admin.from("media_assets").select("id").eq("brand_id", brand.id).eq("title", sample.title).limit(1);
      let assetId = before?.[0]?.id as string | undefined;
      if (!assetId) {
        const base = appBase(process.env);
        const res = base ? await fetch(`${base}/samples/${sample.file}`, { cache: "no-store" }) : null;
        if (!res || !res.ok) throw new Error("the sample recording could not be read from the app");
        assetId = await uploadGenerated(admin, brand.id, `sample-${sample.file}`, "video/mp4", await res.arrayBuffer(), brand.created_by);
        await admin.from("media_assets").update({ title: sample.title, description: sample.about, tags: ["sample", "test"] }).eq("id", assetId);
      }
      const wanted = `A short from your footage: ${sample.title}`;
      if (used.has(wanted)) {
        result.notes.push(`“${sample.title}” has already been edited; open that post in Posts to see the result.`);
        continue;
      }
      const made = await createFootagePost(admin, { brandId: brand.id, userId: brand.created_by, language: brand.primary_language ?? "English", asset: { id: assetId, title: sample.title }, brief: { mode: "auto", context: sample.context } });
      if (made.ok) result.created.push({ title: wanted, format: "footage", contentId: made.contentId });
      else result.notes.push(`The footage test could not be started: ${made.error}`);
    } catch (error) {
      result.notes.push(`The footage test could not be started: ${error instanceof Error ? error.message : "unknown error"}.`);
    }
  }
  return result;
}

"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getActiveBrand, getBrands, getUser } from "@/lib/brand";
import { appAnswersAt, normalizeAppUrl } from "@/lib/app-url";

function go(kind: "error" | "notice", message: string): never {
  redirect(`/settings?${kind}=${encodeURIComponent(message)}`);
}

export async function saveAppUrl(formData: FormData) {
  const user = await getUser();
  const brands = await getBrands();
  if (!brands.some((b) => b.role === "owner")) go("error", "Only a brand owner can change the app's address.");

  let origin: string;
  try {
    origin = normalizeAppUrl(String(formData.get("app_url") ?? ""));
  } catch (error) {
    go("error", error instanceof Error ? error.message : "Enter a valid address.");
  }
  const check = await appAnswersAt(origin);
  if (!check.ok) go("error", `Not saved. ${check.reason}`);

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("app_settings")
    .update({ app_url: origin, updated_by: user.id, updated_at: new Date().toISOString() })
    .eq("id", true)
    .select("app_url");
  if (error) go("error", error.message);
  if (!data || data.length === 0) go("error", "The address could not be saved. You may not have permission.");
  revalidatePath("/settings");
  go("notice", `Saved. The app's address is now ${origin}.`);
}

// The backup address: the Vercel one, which keeps working if the main
// domain is down. Saved only once the app answers there.
export async function saveBackupUrl(formData: FormData) {
  const user = await getUser();
  const brands = await getBrands();
  if (!brands.some((b) => b.role === "owner")) go("error", "Only a brand owner can change the app's address.");
  let origin: string;
  try {
    origin = normalizeAppUrl(String(formData.get("backup_url") ?? ""));
  } catch (error) {
    go("error", error instanceof Error ? error.message : "Enter a valid address.");
  }
  const check = await appAnswersAt(origin);
  if (!check.ok) go("error", `Not saved. ${check.reason}`);
  const { adminConfigured, createAdminClient } = await import("@/lib/supabase/admin");
  if (!adminConfigured()) go("error", "The server is missing SUPABASE_SECRET_KEY, so this cannot be saved yet.");
  const { saveBackupAddress } = await import("@/lib/app-addresses-server");
  await saveBackupAddress(createAdminClient(), origin, user.id);
  revalidatePath("/settings");
  go("notice", `Saved. The backup address is now ${origin}.`);
}

// The channels every post goes to unless other ones are ticked on the post.
export async function saveDefaultChannels(formData: FormData) {
  const user = await getUser();
  const brand = await getActiveBrand();
  if (brand.role !== "owner") go("error", "Only the brand owner can change the default channels.");
  const { PUBLISHABLE_LABELS, DEFAULT_CHANNELS_ACTION } = await import("@/lib/content/default-channels");
  const channels = formData.getAll("channels").map(String).filter((c) => PUBLISHABLE_LABELS.includes(c));
  const carouselVideo = formData.get("carousel_video") === "on";
  const scheduleOnApprove = formData.get("auto_schedule") === "on";
  const instagramStory = formData.get("instagram_story") === "on";
  const supabase = await createClient();
  const { error } = await supabase.from("audit_logs").insert({ brand_id: brand.id, actor_id: user.id, actor_type: "user", action: DEFAULT_CHANNELS_ACTION, entity_type: "brand", entity_id: brand.id, details: { channels, carouselVideo, scheduleOnApprove, instagramStory } });
  if (error) go("error", error.message);
  revalidatePath("/settings");
  const where = channels.length ? `Saved. Every post now goes to ${channels.join(", ")} unless you tick other channels on the post.` : "Saved. Posts now go only to the channels ticked on each post.";
  go("notice", `${where} ${carouselVideo ? "A carousel's video is also posted beside its slides." : "A carousel's video goes to YouTube only."} ${scheduleOnApprove ? "Approving a post also schedules it." : "Approved posts wait under Needs me → Ready to schedule until you schedule them."} ${instagramStory ? "Instagram posts are also shared to your Story." : "Instagram posts are not shared to your Story."}`);
}

const LANGUAGES = ["English", "Hindi", "Hinglish"] as const;

// Lets the owner edit the active brand's basics, including its primary language.
export async function updateBrandSettings(formData: FormData) {
  const user = await getUser();
  const brand = await getActiveBrand();
  if (brand.role !== "owner") go("error", "Only the brand owner can change these settings.");

  const name = String(formData.get("name") ?? "").trim();
  if (name.length < 2 || name.length > 80) go("error", "Give the brand a name of 2 to 80 characters.");
  const primary = String(formData.get("primary_language") ?? "").trim();
  if (!LANGUAGES.includes(primary as (typeof LANGUAGES)[number])) go("error", "Choose a valid primary language.");
  const chosen = formData.getAll("languages").map(String).filter((l) => LANGUAGES.includes(l as (typeof LANGUAGES)[number]));
  // The primary language is always one of the brand's languages.
  const languages = [...new Set([primary, ...chosen])];
  const timezone = String(formData.get("timezone") ?? brand.timezone).trim().slice(0, 64) || "Asia/Singapore";

  const supabase = await createClient();
  const { error } = await supabase
    .from("brands")
    .update({ name, primary_language: primary, languages, timezone })
    .eq("id", brand.id);
  if (error) go("error", error.message);

  // Keep the Brand Kit's default voice in step with the primary language.
  if (primary === "Hindi") {
    await supabase
      .from("brand_kits")
      .upsert({ brand_id: brand.id, voice_locale: "hi-IN", voice_name: "hi-IN-SwaraNeural", updated_by: user.id, updated_at: new Date().toISOString() }, { onConflict: "brand_id" })
      .select("brand_id");
  } else {
    // A warm, natural English voice (it also speaks Hindi, so per-video Hindi
    // switches keep the same voice identity).
    await supabase
      .from("brand_kits")
      .upsert({ brand_id: brand.id, voice_locale: "en-US", voice_name: "en-US-AvaMultilingualNeural", updated_by: user.id, updated_at: new Date().toISOString() }, { onConflict: "brand_id" })
      .select("brand_id");
  }

  revalidatePath("/", "layout");
  go("notice", `Saved. ${brand.name === name ? "" : "Renamed. "}Primary language is now ${primary}.`);
}

// Saves when posts go out: the audience's time zone, the posting days and the
// times of day. Used when a post is scheduled to publish and when a month is planned.
export async function savePostingSchedule(formData: FormData) {
  const brand = await getActiveBrand();
  if (brand.role !== "owner") go("error", "Only the brand owner can change the posting schedule.");
  const { isValidTimeZone, parseTimes } = await import("@/lib/content/posting-schedule");
  const typed = String(formData.get("timezone_other") ?? "").trim();
  const timezone = typed || String(formData.get("timezone") ?? "").trim();
  if (!isValidTimeZone(timezone)) go("error", "That time zone is not recognised. Use a name such as Asia/Kolkata.");
  const days = [...new Set(formData.getAll("days").map((d) => Number(d)).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort((a, b) => a - b);
  if (days.length === 0) go("error", "Choose at least one day to post on.");
  const weekdayTimes = parseTimes(String(formData.get("weekday_times") ?? ""));
  const weekendTimes = parseTimes(String(formData.get("weekend_times") ?? ""));
  if (weekdayTimes.length === 0 || weekendTimes.length === 0) go("error", "Give at least one time for weekdays and one for weekends, for example 20:00 or 8 pm.");
  const supabase = await createClient();
  const { error } = await supabase.from("brands").update({ posting_schedule: { timezone, days, weekdayTimes, weekendTimes } }).eq("id", brand.id);
  if (error) go("error", error.code === "PGRST204" || /posting_schedule/.test(error.message) ? "To save a posting schedule, run migration 0027_posting_schedule.sql in Supabase first." : error.message);
  revalidatePath("/settings");
  go("notice", "Posting schedule saved. It applies to posts you schedule from now on, and to the next month you plan.");
}

// Saves which built-in voice records English posts and which records Hindi
// posts. It applies to every voiceover recorded from now on.
export async function saveVoiceChoice(formData: FormData) {
  const brand = await getActiveBrand();
  if (brand.role !== "owner") go("error", "Only the brand owner can change the voice.");
  const { isBuiltInVoice, BUILT_IN_VOICES } = await import("@/lib/media/builtin-voices");
  const { parseIdentity } = await import("@/lib/brand-kit/identity");
  const english = String(formData.get("voice_en") ?? "");
  const hindi = String(formData.get("voice_hi") ?? "");
  if (!isBuiltInVoice(english, "English") || !isBuiltInVoice(hindi, "Hindi")) go("error", "Choose one voice for English and one for Hindi.");
  const user = await getUser();
  const supabase = await createClient();
  const { data: kit } = await supabase.from("brand_kits").select("*").eq("brand_id", brand.id).maybeSingle();
  const current = parseIdentity((kit as { identity?: unknown } | null)?.identity);
  // "My own voice" needs a recording to copy it from, and the owner's word
  // that the voice is theirs to use.
  let ownVoiceAssetId = current.ownVoiceAssetId;
  if (english === "own_voice") {
    const recording = String(formData.get("own_voice_asset") ?? "");
    if (!recording) go("error", "Choose the recording of your voice. Upload it to the Media library first (an audio file of 20 to 30 seconds of you speaking).");
    if (formData.get("own_voice_consent") !== "on") go("error", "Tick the box to confirm the voice in the recording is your own, or one you have permission to use.");
    const { data: asset } = await supabase.from("media_assets").select("id, kind").eq("id", recording).eq("brand_id", brand.id).maybeSingle();
    if (!asset || asset.kind !== "audio") go("error", "That recording is no longer in the library. Choose another audio file.");
    ownVoiceAssetId = recording;
  }
  const identity = { ...current, builtInVoice: english, builtInVoiceHindi: hindi, ownVoiceAssetId };
  const { error } = await supabase.from("brand_kits").upsert({ brand_id: brand.id, identity, updated_by: user.id, updated_at: new Date().toISOString() }, { onConflict: "brand_id" });
  if (error) go("error", error.code === "PGRST204" || /identity/.test(error.message) ? "To save a voice, run migration 0028_brand_identity.sql in Supabase first." : error.message);
  revalidatePath("/settings");
  const label = (key: string) => BUILT_IN_VOICES.find((v) => v.key === key)?.label ?? key;
  go("notice", `Voice saved: ${label(english)} for English, ${label(hindi)} for Hindi. Every voiceover recorded from now on uses it. To hear it on an existing post, open the post and press Regenerate voiceover.`);
}

// Saves what the public pages show (the app's name, who runs it, a contact
// address) and the code that proves to Google the address is the owner's.
// Google's review of an app that connects to YouTube reads those pages.
export async function savePublicPages(formData: FormData) {
  const user = await getUser();
  const brands = await getBrands();
  if (!brands.some((b) => b.role === "owner")) go("error", "Only a brand owner can change the public pages.");
  const { adminConfigured, createAdminClient } = await import("@/lib/supabase/admin");
  if (!adminConfigured()) go("error", "The server is missing SUPABASE_SECRET_KEY, so this cannot be saved yet.");
  const { cleanEmail, cleanName, cleanVerification } = await import("@/lib/public-site-core");
  const { savePublicSite } = await import("@/lib/public-site");

  const emailTyped = String(formData.get("contact_email") ?? "").trim();
  const codeTyped = String(formData.get("google_verification") ?? "").trim();
  const contactEmail = cleanEmail(emailTyped);
  const googleVerification = cleanVerification(codeTyped);
  if (emailTyped && !contactEmail) go("error", "That contact email does not look like an email address.");
  if (codeTyped && !googleVerification) go("error", "That does not look like the code from Google Search Console. Paste either the whole line that starts with <meta name=\"google-site-verification\" or only the code inside content=\"…\".");

  await savePublicSite(createAdminClient(), { appName: cleanName(formData.get("app_name")), operator: cleanName(formData.get("operator")), contactEmail, googleVerification }, user.id);
  revalidatePath("/", "layout");
  go(
    "notice",
    `Saved. The public pages now show it${googleVerification ? ", and the home page carries the Google code: go back to Search Console and press Verify" : ""}. ${contactEmail ? "" : "Add a contact email before asking Google to review the app: the privacy policy must say where questions go."}`.trim(),
  );
}

// The topics the monthly technical campaign works through, one per line.
export async function saveTechTopics(formData: FormData) {
  const user = await getUser();
  const brand = await getActiveBrand();
  if (brand.role !== "owner") go("error", "Only the brand owner can change the technical topics.");
  const { TECH_TOPICS_ACTION, topicsFromText } = await import("@/lib/campaigns/tech-track");
  const topics = topicsFromText(String(formData.get("topics") ?? ""));
  const supabase = await createClient();
  const { error } = await supabase.from("audit_logs").insert({ brand_id: brand.id, actor_id: user.id, actor_type: "user", action: TECH_TOPICS_ACTION, entity_type: "brand", entity_id: brand.id, details: { topics } });
  if (error) go("error", error.message);
  revalidatePath("/settings");
  go("notice", topics.length > 0 ? `Saved ${topics.length} technical topics. Each month's suggestions include one technical campaign, three topics at a time.` : "Saved. The built-in list of technical topics is used.");
}

export async function saveCollaborators(formData: FormData) {
  const user = await getUser();
  const brand = await getActiveBrand();
  if (brand.role !== "owner") go("error", "Only the brand owner can change collaborators.");
  const { COLLABORATORS_ACTION, collaboratorsFromForm } = await import("@/lib/social/collaborators");
  const rows = Math.max(0, Math.min(20, Number(formData.get("rows")) || 0));
  const { list, problems } = collaboratorsFromForm(formData, rows);
  if (problems.length > 0) go("error", `Not saved. ${problems.join(" ")}`);
  const supabase = await createClient();
  const { error } = await supabase.from("audit_logs").insert({ brand_id: brand.id, actor_id: user.id, actor_type: "user", action: COLLABORATORS_ACTION, entity_type: "brand", entity_id: brand.id, details: { collaborators: list } });
  if (error) go("error", error.message);
  revalidatePath("/settings");
  go(
    "notice",
    list.length === 0
      ? "Saved. No collaborators are added to posts."
      : `Saved ${list.length} collaborator${list.length === 1 ? "" : "s"}. They are added to matching posts from the next one published.`,
  );
}

export async function savePersonalQuestions(formData: FormData) {
  const user = await getUser();
  const brand = await getActiveBrand();
  if (brand.role !== "owner") go("error", "Only the brand owner can change this.");
  const { PERSONAL_QUESTIONS_ACTION } = await import("@/lib/content/owner-questions-core");
  const mode = formData.get("mode") === "never" ? "never" : "essential";
  const supabase = await createClient();
  const { error } = await supabase.from("audit_logs").insert({ brand_id: brand.id, actor_id: user.id, actor_type: "user", action: PERSONAL_QUESTIONS_ACTION, entity_type: "brand", entity_id: brand.id, details: { mode } });
  if (error) go("error", error.message);
  revalidatePath("/settings");
  go(
    "notice",
    mode === "never"
      ? "Saved. Posts never ask about your life: when your own story is not in Personal knowledge, they are written as honest general posts. Questions already waiting stay on Needs me until you answer or skip them."
      : "Saved. Posts ask only when they promise your own test or story, with at most four short questions.",
  );
}

// Personal knowledge meaning search: automatic (from 2,000 facts), on now, or off.
export async function saveVectorMode(formData: FormData) {
  const user = await getUser();
  const brand = await getActiveBrand();
  if (brand.role !== "owner") go("error", "Only the brand owner can change this.");
  const { VECTOR_SETTING_ACTION, VECTOR_AUTO_AT } = await import("@/lib/knowledge/vectors-core");
  const raw = String(formData.get("vectors") ?? "auto");
  const mode = raw === "on" || raw === "off" ? raw : "auto";
  const supabase = await createClient();
  const { error } = await supabase.from("audit_logs").insert({ brand_id: brand.id, actor_id: user.id, actor_type: "user", action: VECTOR_SETTING_ACTION, entity_type: "brand", entity_id: brand.id, details: { mode } });
  if (error) go("error", error.message);
  revalidatePath("/settings");
  go(
    "notice",
    mode === "on"
      ? "Saved. Meaning search is on: each post is given the facts closest in meaning to it. Fingerprints are made in the background."
      : mode === "off"
        ? "Saved. Meaning search is off; facts are chosen by topic and words."
        : `Saved. Meaning search switches on by itself at ${VECTOR_AUTO_AT.toLocaleString("en-SG")} facts.`,
  );
}

// Asks each platform whether the saved collaborator accounts exist and can
// take a collaboration (nothing is posted), and keeps the result to show.
export async function checkCollaboratorsAction() {
  const user = await getUser();
  const brand = await getActiveBrand();
  if (brand.role !== "owner") go("error", "Only the brand owner can check collaborators.");
  const { adminConfigured, createAdminClient } = await import("@/lib/supabase/admin");
  if (!adminConfigured()) go("error", "The server is missing SUPABASE_SECRET_KEY, so the accounts cannot be checked.");
  const admin = createAdminClient();
  const { readCollaborators } = await import("@/lib/social/collaborators-server");
  const { checkCollaborators } = await import("@/lib/social/collaborator-check");
  const list = await readCollaborators(admin, brand.id);
  if (list.length === 0) go("error", "Save a collaborator first.");
  const lines = await checkCollaborators(admin, brand.id, list);
  const supabase = await createClient();
  await supabase.from("audit_logs").insert({ brand_id: brand.id, actor_id: user.id, actor_type: "user", action: "brand.collaborators_check", entity_type: "brand", entity_id: brand.id, details: { at: new Date().toISOString(), lines } });
  revalidatePath("/settings");
  const bad = lines.filter((l) => !l.ok).length;
  go(bad === 0 ? "notice" : "error", lines.length === 0 ? "Nothing to check: no Instagram, Facebook or YouTube account is filled in." : bad === 0 ? `All ${lines.length} accounts checked and found. See the result under Collaborators.` : `${bad} of ${lines.length} accounts need attention. See the result under Collaborators.`);
}

// Never an empty posting time: the slot keeper's settings.
export async function saveKeeper(formData: FormData) {
  const user = await getUser();
  const brand = await getActiveBrand();
  if (brand.role !== "owner") go("error", "Only the brand owner can change this.");
  const { KEEPER_ACTION, parseKeeper } = await import("@/lib/content/keeper-core");
  const perDayRaw = String(formData.get("perDay") ?? "schedule");
  const settings = parseKeeper({
    enabled: formData.get("enabled") === "on",
    perDay: perDayRaw === "schedule" ? "schedule" : Number(perDayRaw),
    planDays: Number(formData.get("planDays")),
    shelfSize: Number(formData.get("shelfSize")),
    fillHours: Number(formData.get("fillHours")),
  });
  const supabase = await createClient();
  const { error } = await supabase.from("audit_logs").insert({ brand_id: brand.id, actor_id: user.id, actor_type: "user", action: KEEPER_ACTION, entity_type: "brand", entity_id: brand.id, details: settings });
  if (error) go("error", error.message);
  revalidatePath("/settings");
  go("notice", settings.enabled ? `Saved. The next ${settings.planDays} days are kept planned, ${settings.shelfSize} approved posts are kept on the reserve shelf, and a posting time with no scheduled post is filled from the shelf ${settings.fillHours} hours ahead.` : "Saved. The slot keeper is off: empty posting times are not filled.");
}

// How many Hindi versions of the best English posts are made a week.
export async function saveHindiVersions(formData: FormData) {
  const user = await getUser();
  const brand = await getActiveBrand();
  if (brand.role !== "owner") go("error", "Only the brand owner can change this.");
  const { HINDI_SETTING_ACTION, parseHindiPerWeek } = await import("@/lib/content/hindi-versions-core");
  const perWeek = parseHindiPerWeek({ perWeek: Number(formData.get("perWeek")) });
  const supabase = await createClient();
  const { error } = await supabase.from("audit_logs").insert({ brand_id: brand.id, actor_id: user.id, actor_type: "user", action: HINDI_SETTING_ACTION, entity_type: "brand", entity_id: brand.id, details: { perWeek } });
  if (error) go("error", error.message);
  revalidatePath("/settings");
  go("notice", perWeek === 0 ? "Saved. No Hindi versions are made." : `Saved. ${perWeek} Hindi version${perWeek === 1 ? " is" : "s are"} made a week from your best approved English videos; each waits for your approval.`);
}

// How each topic's explainer scenes look, and captions over whiteboards.
export async function saveVideoStyle(formData: FormData) {
  const user = await getUser();
  const brand = await getActiveBrand();
  if (brand.role !== "owner") go("error", "Only the brand owner can change this.");
  const { VIDEO_STYLE_ACTION, isBoardStyle } = await import("@/lib/media/video-style");
  const byPillar: Record<string, string> = {};
  for (const [key, value] of formData.entries()) {
    const m = /^style_([0-9a-f-]{36})$/i.exec(key);
    if (m && isBoardStyle(value)) byPillar[m[1]] = String(value);
  }
  const captionsOnBoards = formData.get("captions_on_boards") === "on";
  const supabase = await createClient();
  const { error } = await supabase.from("audit_logs").insert({ brand_id: brand.id, actor_id: user.id, actor_type: "user", action: VIDEO_STYLE_ACTION, entity_type: "brand", entity_id: brand.id, details: { byPillar, captionsOnBoards } });
  if (error) go("error", error.message);
  revalidatePath("/settings");
  go("notice", `Saved. New videos follow these styles${captionsOnBoards ? ", with captions over whiteboard scenes" : "; whiteboard scenes show no running captions"}.`);
}

// Festivals, holidays and seasons in the monthly plan (on unless switched off).
export async function saveSeasonalEvents(formData: FormData) {
  const user = await getUser();
  const brand = await getActiveBrand();
  if (brand.role !== "owner") go("error", "Only the brand owner can change this.");
  const { SEASONAL_ACTION } = await import("@/lib/campaigns/seasonal");
  const enabled = formData.get("enabled") === "on";
  const supabase = await createClient();
  const { error } = await supabase.from("audit_logs").insert({ brand_id: brand.id, actor_id: user.id, actor_type: "user", action: SEASONAL_ACTION, entity_type: "brand", entity_id: brand.id, details: { enabled } });
  if (error) go("error", error.message);
  revalidatePath("/settings");
  go("notice", enabled ? "Saved. Each month's plan includes posts for the festivals, holidays and seasons coming up." : "Saved. Festivals and events are no longer added to the monthly plan by themselves.");
}

// Long YouTube videos a week (0 to 3; one by default).
export async function saveLongVideos(formData: FormData) {
  const user = await getUser();
  const brand = await getActiveBrand();
  if (brand.role !== "owner") go("error", "Only the brand owner can change this.");
  const { LONG_SETTING_ACTION, parseLongPerWeek } = await import("@/lib/content/long-videos-core");
  const perWeek = parseLongPerWeek({ perWeek: Number(formData.get("perWeek")) });
  const supabase = await createClient();
  const { error } = await supabase.from("audit_logs").insert({ brand_id: brand.id, actor_id: user.id, actor_type: "user", action: LONG_SETTING_ACTION, entity_type: "brand", entity_id: brand.id, details: { perWeek } });
  if (error) go("error", error.message);
  revalidatePath("/settings");
  go("notice", perWeek === 0 ? "Saved. No long videos are made." : `Saved. ${perWeek} long YouTube video${perWeek === 1 ? " is" : "s are"} planned a week; each waits for your approval like any post.`);
}

// How posts are written: by the app's AI as soon as they are planned, or in
// writing batches (a free chat app, or the open model on the video worker).
export async function saveWritingMode(formData: FormData) {
  const user = await getUser();
  const brand = await getActiveBrand();
  if (brand.role !== "owner") go("error", "Only the brand owner can change this.");
  const { WRITING_MODE_ACTION, parseWritingMode } = await import("@/lib/content/batch-core");
  const supabase = await createClient();
  // The GitHub worker is switched in AI Gateway; its choice is kept here.
  const { readWritingMode } = await import("@/lib/content/batch");
  const current = await readWritingMode(supabase, brand.id);
  const mode = parseWritingMode({ mode: formData.get("mode"), worker: current.worker, appWithinDays: Number(formData.get("appWithinDays")) });
  const { error } = await supabase.from("audit_logs").insert({ brand_id: brand.id, actor_id: user.id, actor_type: "user", action: WRITING_MODE_ACTION, entity_type: "brand", entity_id: brand.id, details: mode });
  if (error) go("error", error.message);
  revalidatePath("/", "layout");
  go(
    "notice",
    mode.mode === "app"
      ? `Saved. The AI providers write each post as soon as it is planned.${mode.worker ? " The GitHub worker writes, each night, any post due within a week that is still unwritten." : ""}`
      : `Saved. Planned posts wait for you to write them with ChatGPT (Needs me → Scripts to get from ChatGPT).${mode.worker ? " The GitHub worker writes, each night, those due within a week." : ""}${mode.appWithinDays > 0 ? ` A post still unwritten ${mode.appWithinDays} day${mode.appWithinDays === 1 ? "" : "s"} before its date is written by the app's AI.` : " The app's AI never writes them."}`,
  );
}

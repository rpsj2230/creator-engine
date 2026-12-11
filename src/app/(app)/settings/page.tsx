import type { Metadata } from "next";
import Link from "@/components/app-link";
import { headers } from "next/headers";
import { checkCollaboratorsAction, saveAppUrl, saveKeeper, saveBackupUrl, saveCollaborators, savePersonalQuestions, saveHindiVersions, saveLongVideos, saveSeasonalEvents, saveWritingMode, saveVideoStyle, saveVectorMode, saveDefaultChannels, savePostingSchedule, savePublicPages, saveTechTopics, saveVoiceChoice, updateBrandSettings } from "@/app/settings-actions";
import { readCollaborators } from "@/lib/social/collaborators-server";
import { setCollabReminders } from "@/app/content-actions";
import { MAX_COLLABORATORS } from "@/lib/social/collaborators";
import { ReopenCollabButton } from "@/components/collab-invites";
import { CollaboratorRows } from "@/components/collaborator-rows";
import { parsePersonalQuestionsMode, PERSONAL_QUESTIONS_ACTION } from "@/lib/content/owner-questions-core";
import { RETRIEVAL_THRESHOLD } from "@/lib/knowledge/topics";
import { VECTOR_AUTO_AT } from "@/lib/knowledge/vectors-core";
import { CHANNEL_FORMATS, PUBLISHABLE_LABELS } from "@/lib/content/default-channels";
import { readAutoSchedule, readInstagramStory, readDefaultChannels } from "@/lib/content/default-channels-server";
import { parseTechTopics, TECH_TOPICS_ACTION, techTopicsFor } from "@/lib/campaigns/tech-track";
import { nextMonthWindow } from "@/lib/campaigns/strategy";
import { normalizePlatform } from "@/lib/social/core";
import { outsideSettings } from "@/lib/app-addresses";
import { readAppAddresses } from "@/lib/app-addresses-server";
import { appAnswersAt } from "@/lib/app-url";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";
import { CopyValue } from "@/components/copy-value";
import { publicFacts } from "@/lib/public-site";
import { publicAppName, publicSiteGaps } from "@/lib/public-site-core";
import { MusicPreview } from "@/components/music-preview";
import { PresenterSettingsCard } from "@/components/presenter-settings";
import { isSystemMade } from "@/lib/media/system-media";
import type { LibraryPicture } from "@/lib/media/presenter-settings-core";
import { parseIdentity } from "@/lib/brand-kit/identity";
import { azureConfigured } from "@/lib/media/azure-tts";
import { builtInVoice, OWN_VOICE_KEY, voiceSampleUrl, voicesFor } from "@/lib/media/builtin-voices";
import { COMMON_ZONES, DAY_NAMES, formatInZone, parseSchedule, upcomingSlots, zoneLabel } from "@/lib/content/posting-schedule";
import { renderDispatchConfigured } from "@/lib/worker-dispatch";
import { Flash, type FlashParams } from "@/components/flash";
import { UseCurrentAddress } from "@/components/use-current-address";
import { getActiveBrand, getBrands } from "@/lib/brand";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage({ searchParams }: { searchParams: FlashParams }) {
  const flash = await searchParams;
  const brands = await getBrands();
  const active = await getActiveBrand();
  const isOwner = brands.some((b) => b.role === "owner");
  const supabase = await createClient();
  const { data, error } = await supabase.from("app_settings").select("app_url").maybeSingle();
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "";
  const here = host ? `https://${host}` : "";
  const saved = data?.app_url ?? null;
  const [defaultChannels, autoSchedule, techRows, collaborators, pillarRows, questionModeRows, instagramStory] = await Promise.all([
    readDefaultChannels(supabase, active.id),
    readAutoSchedule(supabase, active.id),
    supabase.from("audit_logs").select("details").eq("brand_id", active.id).eq("action", TECH_TOPICS_ACTION).order("id", { ascending: false }).limit(1),
    readCollaborators(supabase, active.id),
    supabase.from("content_pillars").select("id, name, parent_id, status, sort_order").eq("brand_id", active.id).order("sort_order", { ascending: true }),
    supabase.from("audit_logs").select("details").eq("brand_id", active.id).eq("action", PERSONAL_QUESTIONS_ACTION).order("id", { ascending: false }).limit(1),
    readInstagramStory(supabase, active.id),
  ]);
  const { HINDI_SETTING_ACTION, parseHindiPerWeek } = await import("@/lib/content/hindi-versions-core");
  const { data: hindiRows } = await supabase.from("audit_logs").select("details").eq("brand_id", active.id).eq("action", HINDI_SETTING_ACTION).order("id", { ascending: false }).limit(1);
  const hindiPerWeek = parseHindiPerWeek((hindiRows?.[0] as { details?: unknown } | undefined)?.details ?? null);
  const { LONG_SETTING_ACTION, parseLongPerWeek } = await import("@/lib/content/long-videos-core");
  const { data: longRows } = await supabase.from("audit_logs").select("details").eq("brand_id", active.id).eq("action", LONG_SETTING_ACTION).order("id", { ascending: false }).limit(1);
  const longPerWeek = parseLongPerWeek((longRows?.[0] as { details?: unknown } | undefined)?.details ?? null);
  const { readWritingMode } = await import("@/lib/content/batch");
  const writing = await readWritingMode(supabase, active.id);
  const { SEASONAL_ACTION, parseSeasonalSetting } = await import("@/lib/campaigns/seasonal");
  const { liveEvents } = await import("@/lib/campaigns/seasonal-server");
  const { data: seasonalRows } = await supabase.from("audit_logs").select("details").eq("brand_id", active.id).eq("action", SEASONAL_ACTION).order("id", { ascending: false }).limit(1);
  const seasonalOn = parseSeasonalSetting((seasonalRows?.[0] as { details?: unknown } | undefined)?.details ?? null).enabled;
  const { events: comingEvents, fromCalendars } = await liveEvents(supabase, active.id, new Date().toISOString().slice(0, 10), 75);
  const { VIDEO_STYLE_ACTION, parseVideoStyle } = await import("@/lib/media/video-style");
  const { data: styleRows } = await supabase.from("audit_logs").select("details").eq("brand_id", active.id).eq("action", VIDEO_STYLE_ACTION).order("id", { ascending: false }).limit(1);
  const videoStyle = parseVideoStyle((styleRows?.[0] as { details?: unknown } | undefined)?.details ?? null);
  const questionMode = parsePersonalQuestionsMode((questionModeRows.data?.[0] as { details?: unknown } | undefined)?.details ?? null);
  // Personal knowledge meaning search: setting, database step, progress.
  const { readVectorMode, vectorsInstalled } = await import("@/lib/knowledge/vectors");
  const [vectorMode, vectorReady, factCountR] = await Promise.all([
    readVectorMode(supabase, active.id),
    vectorsInstalled(supabase),
    supabase.from("personal_knowledge").select("id", { count: "exact", head: true }).eq("brand_id", active.id).eq("verified", true),
  ]);
  const factCount = factCountR.count ?? 0;
  const { readKeeper } = await import("@/lib/content/keeper");
  const keeper = await readKeeper(supabase, active.id);
  const embeddedCount = vectorReady ? ((await supabase.from("personal_knowledge").select("id", { count: "exact", head: true }).eq("brand_id", active.id).eq("verified", true).not("embedded_at", "is", null)).count ?? 0) : 0;
  const pillars = ((pillarRows.data ?? []) as { id: string; name: string; parent_id: string | null; status: string }[]).filter((p) => p.status === "approved" && !p.parent_id);
  // The last "Check these accounts" result.
  const { data: checkRows } = await supabase.from("audit_logs").select("details").eq("brand_id", active.id).eq("action", "brand.collaborators_check").order("id", { ascending: false }).limit(1);
  const collabTodo = await import("@/lib/social/collab-todo");
  const [collabReminders, collabsDone] = await Promise.all([
    collabTodo.collabRemindersOn(supabase, active.id),
    active.role === "owner" ? collabTodo.recentlyDoneCollabs(supabase, active.id).catch(() => []) : Promise.resolve([]),
  ]);
  const collabCheck = (checkRows?.[0] as { details?: { at: string; lines: { name: string; channel: string; ok: boolean; detail: string }[] } } | undefined)?.details ?? null;
  const techTopics = parseTechTopics((techRows.data?.[0] as { details?: unknown } | undefined)?.details ?? null);
  const nextTechTopics = techTopicsFor(nextMonthWindow(new Date().toISOString().slice(0, 10)).start.slice(0, 7), techTopics);
  // The backup address, and whether each address answers right now.
  const addresses = adminConfigured() ? await readAppAddresses(createAdminClient()) : { main: saved, backup: process.env.APP_BASE_URL?.trim() || null };
  const [mainCheck, backupCheck] = await Promise.all([
    addresses.main ? appAnswersAt(addresses.main, 4000) : Promise.resolve(null),
    addresses.backup ? appAnswersAt(addresses.backup, 4000) : Promise.resolve(null),
  ]);
  const outside = outsideSettings(addresses);
  // The posting schedule (the column arrives with migration 0027).
  const { data: scheduleRow, error: scheduleError } = await supabase.from("brands").select("posting_schedule").eq("id", active.id).maybeSingle();
  const schedule = parseSchedule((scheduleRow as { posting_schedule?: unknown } | null)?.posting_schedule ?? null, active.timezone);
  const knownZone = COMMON_ZONES.some((z) => z.zone === schedule.timezone);
  const nextSlots = upcomingSlots(schedule);
  const autoStart = renderDispatchConfigured();
  // The voice chosen for each language (a default applies until one is saved).
  const { data: kitRow } = await supabase.from("brand_kits").select("*").eq("brand_id", active.id).maybeSingle();
  const identity = parseIdentity((kitRow as { identity?: unknown } | null)?.identity);
  const chosenEnglish = builtInVoice(identity.builtInVoice, "English").key;
  const chosenHindi = builtInVoice(identity.builtInVoiceHindi, "Hindi").key;
  const azureOn = azureConfigured();
  // Audio the owner uploaded themselves (not voiceovers the system recorded).
  const { data: audioRows } = await supabase.from("media_assets").select("id, title, tags").eq("brand_id", active.id).eq("kind", "audio").order("created_at", { ascending: false }).limit(100);
  const recordings = ((audioRows ?? []) as { id: string; title: string; tags: string[] | null }[]).filter((a) => !/^voiceover-/.test(a.title));
  // The presenter: the owner's own videos (not the system's) to choose looks from.
  const { data: videoRows } = await supabase.from("media_assets").select("id, title, tags").eq("brand_id", active.id).eq("kind", "video").order("created_at", { ascending: false }).limit(150);
  const ownVideos = ((videoRows ?? []) as { id: string; title: string; tags: string[] | null }[]).filter((v) => !isSystemMade(v.tags));
  // ...and the pictures to choose photos for covers from (the card keeps the owner's own).
  const { data: pictureRows } = await supabase.from("media_assets").select("id, title, tags, uploaded_by").eq("brand_id", active.id).eq("kind", "image").order("created_at", { ascending: false }).limit(200);
  const kitColors = kitRow as { accent_color?: string | null; background_color?: string | null; text_color?: string | null } | null;
  const coverColors = { accent: kitColors?.accent_color ?? null, background: kitColors?.background_color ?? null, text: kitColors?.text_color ?? null };

  // What the public pages show, and what Google's review still needs.
  const facts = await publicFacts();
  const publicSite = facts.site;
  const publicName = publicAppName({ ...publicSite, appName: "" }, facts.brandName ?? active.name);
  const publicGaps = publicSiteGaps(publicSite);

  return (
    <div className="max-w-3xl">
      <h1 className="mb-4 text-2xl font-bold">Settings</h1>
      <Flash {...flash} />
      <nav aria-label="On this page" className="card mb-6 text-sm">
        <p className="label mb-2">On this page</p>
        <ul className="flex flex-wrap gap-x-4 gap-y-2">
          {[
            ["channels", "Channels"],
            ["posting", "Posting schedule"],
            ["voice", "Voice (hear and choose)"],
            ["video-style", "Video style and scene rules"],
            ["writing", "How posts are written"],
            ["long-videos", "Long YouTube videos"],
            ["events", "Festivals and events"],
            ["hindi", "Hindi videos"],
            ["keeper", "Empty posting times"],
            ["questions", "Questions about your life"],
            ["collaborators", "Collaborators"],
            ["technical", "Technical track"],
            ["knowledge-search", "Personal knowledge search"],
            ["public", "Public pages"],
            ["address", "Web address"],
          ].map(([id, label]) => (
            <li key={id}>
              <a className="text-accent hover:underline" href={`#${id}`}>{label}</a>
            </li>
          ))}
        </ul>
      </nav>
      <section className="card mb-6">
        <h2 className="mb-3 text-lg font-semibold">Brand: {active.name}</h2>
        <form action={updateBrandSettings} className="space-y-4">
          <fieldset disabled={active.role !== "owner"} className="space-y-4">
            <div>
              <label className="label" htmlFor="brand_name">Name</label>
              <input className="input" id="brand_name" name="name" defaultValue={active.name} required minLength={2} maxLength={80} />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="label" htmlFor="primary_language">Primary language</label>
                <select className="input" id="primary_language" name="primary_language" defaultValue={active.primary_language}>
                  {["English", "Hindi", "Hinglish"].map((l) => (
                    <option key={l} value={l}>{l}</option>
                  ))}
                </select>
                <p className="hint mt-1">New posts default to this language, and the Hindi voice is used when it is Hindi.</p>
              </div>
              <div>
                <label className="label" htmlFor="timezone">Time zone</label>
                <input className="input" id="timezone" name="timezone" defaultValue={active.timezone} maxLength={64} />
              </div>
            </div>
            <fieldset>
              <legend className="label">Languages used</legend>
              <div className="flex flex-wrap gap-4">
                {["English", "Hindi", "Hinglish"].map((l) => (
                  <label key={l} className="flex items-center gap-2 text-sm">
                    <input type="checkbox" name="languages" value={l} defaultChecked={active.languages.includes(l)} /> {l}
                  </label>
                ))}
              </div>
            </fieldset>
            {active.role === "owner" && <button className="btn">Save brand settings</button>}
          </fieldset>
        </form>
      </section>
      <section className="card mb-6" id="channels">
        <h2 className="text-lg font-semibold">Channels for every post</h2>
        <p className="hint mt-1">
          Every post goes to these channels unless you tick other ones on the post itself. Each channel takes only what it can:
        </p>
        <ul className="hint mt-2 list-disc space-y-0.5 pl-5">
          {PUBLISHABLE_LABELS.map((label) => {
            const key = normalizePlatform(label);
            return key ? (
              <li key={label}>
                <span className="font-medium text-text">{label}</span>: {CHANNEL_FORMATS[key].says}.
              </li>
            ) : null;
          })}
        </ul>
        <form action={saveDefaultChannels} className="mt-3 space-y-3">
          <div className="flex flex-wrap gap-4">
            {PUBLISHABLE_LABELS.map((label) => (
              <label key={label} className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="channels" value={label} defaultChecked={defaultChannels.includes(label)} disabled={active.role !== "owner"} /> {label}
              </label>
            ))}
          </div>
          <p className="hint">Carousels and image posts go out as their images (Instagram, Facebook, LinkedIn); YouTube, which takes videos only, is left out for them.</p>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" name="instagram_story" className="mt-1" defaultChecked={instagramStory} disabled={active.role !== "owner"} />
            <span>
              <span className="font-medium">Also share each Instagram post to your Story</span>{" "}
              <span className="text-muted">
                A Reel goes to the Story as the video itself when it is 60 seconds or shorter, otherwise as its cover; a carousel as its
                first slide. Apps cannot add stickers or a link to a Story, so it shows the post without a tap-through link.
              </span>
            </span>
          </label>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" name="auto_schedule" className="mt-1" defaultChecked={autoSchedule} disabled={active.role !== "owner"} />
            <span>
              <span className="font-medium">Schedule a post as soon as it is approved</span> (off is recommended).{" "}
              <span className="text-muted">
                Off: approving locks the words, and the post waits under Needs me → Ready to schedule, where you watch the finished
                video and slides and schedule it with one click. On: approving also schedules it at the best free time on its date (or
                the next free posting time), without that second look.
              </span>
            </span>
          </label>
          {active.role === "owner" && <button className="btn-secondary">Save the default channels</button>}
        </form>
      </section>

      <section className="card mb-6" id="keeper">
        <h2 className="text-lg font-semibold">Never an empty posting time</h2>
        <p className="hint mt-1">
          Three layers keep every posting time filled, and only posts you approved are ever published: the coming days are kept planned
          (written early, from your ideas or the evergreen bank); a reserve shelf of posts that are written, built (voice, video, slides)
          and approved, with no date; and shortly before a posting time that has no scheduled post, a shelf post takes it and is scheduled.
          Needs me shows the coming days.
        </p>
        <form action={saveKeeper} className="mt-3 grid gap-3 sm:grid-cols-2">
          <label className="flex items-center gap-2 text-sm sm:col-span-2">
            <input type="checkbox" name="enabled" defaultChecked={keeper.enabled} disabled={active.role !== "owner"} /> Keep every posting time filled
          </label>
          <div>
            <label className="label" htmlFor="perDay">How many posting times to keep filled each day</label>
            <select className="input" id="perDay" name="perDay" defaultValue={String(keeper.perDay)} disabled={active.role !== "owner"}>
              <option value="schedule">Every posting time ({schedule.weekdayTimes.length} on weekdays, {schedule.weekendTimes.length} at weekends)</option>
              <option value="1">1 a day</option>
              <option value="2">2 a day</option>
              <option value="3">3 a day</option>
            </select>
          </div>
          <div>
            <label className="label" htmlFor="planDays">Keep planned ahead</label>
            <select className="input" id="planDays" name="planDays" defaultValue={String(keeper.planDays)} disabled={active.role !== "owner"}>
              {[7, 14, 21, 30].map((d) => <option key={d} value={d}>{d} days</option>)}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="shelfSize">Approved posts on the reserve shelf</label>
            <input className="input" id="shelfSize" name="shelfSize" type="number" min={0} max={20} defaultValue={keeper.shelfSize} disabled={active.role !== "owner"} />
          </div>
          <div>
            <label className="label" htmlFor="fillHours">Fill an empty posting time</label>
            <select className="input" id="fillHours" name="fillHours" defaultValue={String(keeper.fillHours)} disabled={active.role !== "owner"}>
              {[12, 24, 48].map((h) => <option key={h} value={h}>{h} hours before it</option>)}
            </select>
          </div>
          {active.role === "owner" && <button className="btn-secondary sm:col-span-2 sm:justify-self-start">Save</button>}
        </form>
      </section>

      <section className="card mb-6" id="video-style">
        <h2 className="text-lg font-semibold">Video style per topic</h2>
        <p className="hint mt-1">
          How each topic&apos;s explainer scenes look. <span className="font-medium text-text">Whiteboard</span>: handwritten in your colours on a white
          board, a pen writing each word (recommended). <span className="font-medium text-text">Dark boards</span>: the bold dark explainer boards.{" "}
          <span className="font-medium text-text">Footage only</span>: real stock video instead of boards. The opening scene is never a whiteboard,
          and if a whiteboard cannot be drawn the dark board is used, so a video never fails on it.
        </p>
        <details className="mt-3 rounded-lg border border-border p-3 text-sm">
          <summary className="cursor-pointer font-medium">The scene rules every video follows (built in)</summary>
          <p className="hint mt-2">The choice below decides how a board looks. These rules decide which scenes are boards and which are real footage:</p>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            <li><span className="font-medium">AI, agents and other technical topics:</span> about 2 scenes in 3 are explainer boards (a number, a term, steps, a flow, a comparison or a sum), with real footage for the human moments.</li>
            <li><span className="font-medium">Everyday topics (NRI life, Singapore, money habits):</span> about 2 scenes in 3 are real footage, with a board only where the script gives a number, steps or a comparison.</li>
            <li>The first scene (the hook) is real footage, or a big number when the video opens with one, never a whiteboard.</li>
            <li>A board shows only facts, numbers and names said in that scene: never an added statistic or claim.</li>
            <li>Boards keep the text short, never repeat the same board type twice in a row, and footage searches are never repeated.</li>
            <li>Running captions are hidden on whiteboard scenes (the board already shows the key words); they stay on every other scene.</li>
            <li>Your strict visual rules (Brand Kit → Visual rules) apply to every scene, picture and thumbnail.</li>
          </ul>
          <p className="hint mt-2">So &ldquo;Whiteboard&rdquo; for both topics is right: AI videos are mostly whiteboard, NRI life videos mostly real footage, and their boards are whiteboards.</p>
        </details>
        <form action={saveVideoStyle} className="mt-3 space-y-3">
          {pillarRows.data && (pillarRows.data as { id: string; name: string; parent_id: string | null; status: string }[]).filter((p) => !p.parent_id && p.status === "approved").map((p) => (
            <div key={p.id} className="flex flex-wrap items-center gap-3">
              <label className="min-w-40 flex-1 text-sm font-medium" htmlFor={`style_${p.id}`}>{p.name}</label>
              <select className="input w-auto" id={`style_${p.id}`} name={`style_${p.id}`} defaultValue={videoStyle.byPillar[p.id] ?? "whiteboard"} disabled={active.role !== "owner"}>
                <option value="whiteboard">Whiteboard (recommended)</option>
                <option value="dark">Dark boards</option>
                <option value="footage">Footage only</option>
              </select>
            </div>
          ))}
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" name="captions_on_boards" className="mt-1" defaultChecked={videoStyle.captionsOnBoards} disabled={active.role !== "owner"} />
            <span>
              Show running captions over whiteboard scenes <span className="text-muted">(off recommended: the board already shows the key words, and
              two moving texts pull attention apart; captions stay on every other scene, and YouTube also gets a caption track).</span>
            </span>
          </label>
          {active.role === "owner" && <button className="btn-secondary">Save</button>}
        </form>
      </section>

      <section className="card mb-6" id="writing">
        <h2 className="text-lg font-semibold">How posts are written</h2>
        <p className="hint mt-1">
          Who writes the scripts of planned posts. Whoever writes them, every post gets the same brief, is checked when it comes back, and waits
          for your approval; the video, schedule and publishing stay the same. A campaign can also choose for itself (in its settings).
        </p>
        <form action={saveWritingMode} className="mt-3 space-y-3">
          <fieldset disabled={active.role !== "owner"} className="space-y-3">
            <label className="flex items-start gap-2 text-sm">
              <input type="radio" name="mode" value="app" defaultChecked={writing.mode === "app"} className="mt-1" />
              <span>
                <span className="font-medium">The app&apos;s AI (automatic)</span>: as soon as a post is planned, by the providers in AI Gateway.
              </span>
            </label>
            <label className="flex items-start gap-2 text-sm">
              <input type="radio" name="mode" value="batch" defaultChecked={writing.mode === "batch"} className="mt-1" />
              <span>
                <span className="font-medium">You, with ChatGPT (copy and paste, free)</span>: planned posts wait for you under{" "}
                <a href="/content/batch" className="text-accent hover:underline">Write with ChatGPT</a>, where each prompt covers 5 posts (a week or a whole
                month at once). Works with Gemini, Claude or Copilot too.
              </span>
            </label>
            <p className="hint">
              The GitHub worker (a free open model that writes once a night) is {writing.worker ? "on" : "off"}: switch it on or off in its row
              under <a href="/ai" className="text-accent hover:underline">AI Gateway → Providers</a>, where the full order of who writes your posts is shown.
            </p>
            <div>
              <label className="label" htmlFor="appWithinDays">Safety net: if a post still has no script this many days before its date, the app&apos;s AI writes it</label>
              <select className="input w-auto" id="appWithinDays" name="appWithinDays" defaultValue={String(writing.appWithinDays)}>
                {[0, 1, 2, 3, 5, 7].map((n) => (
                  <option key={n} value={n}>{n === 0 ? "Never" : `${n} day${n === 1 ? "" : "s"}${n === 2 ? " (recommended)" : ""}`}</option>
                ))}
              </select>
            </div>
          </fieldset>
          {active.role === "owner" && <button className="btn-secondary">Save</button>}
        </form>
      </section>

      <section className="card mb-6" id="long-videos">
        <h2 className="text-lg font-semibold">Long YouTube videos</h2>
        <p className="hint mt-1">
          Regular, landscape YouTube videos of 6 to 9 minutes in chapters (chapter cards in the video, chapter timestamps in the description, a
          landscape thumbnail). Each is a deep dive on your strongest recent Short, dated on a Saturday, and goes through the same two steps: approve the
          script, then watch the video and schedule it. They go whole to YouTube and LinkedIn; Instagram and Facebook get a vertical teaser of the opening (up to 55 seconds, ending with
          “Full video on YouTube”), on Instagram as a Reel and in your Story, on Facebook with the YouTube link. The long file is then read from
          storage once (by YouTube) instead of three times.
        </p>
        <form action={saveLongVideos} className="mt-3 flex flex-wrap items-end gap-3">
          <div>
            <label className="label" htmlFor="longPerWeek">Long videos a week</label>
            <select className="input w-auto" id="longPerWeek" name="perWeek" defaultValue={String(longPerWeek)} disabled={active.role !== "owner"}>
              {[0, 1, 2, 3].map((n) => (
                <option key={n} value={n}>{n === 0 ? "None" : n === 1 ? "1 (recommended)" : String(n)}</option>
              ))}
            </select>
          </div>
          {active.role === "owner" && <button className="btn-secondary">Save</button>}
        </form>
      </section>

      <section className="card mb-6" id="events">
        <h2 className="text-lg font-semibold">Festivals and events</h2>
        <p className="hint mt-1">
          A standing rule: each month&apos;s plan adds timely posts for the festivals, holidays and seasons coming up, from your angle as an Indian in Singapore
          (for example &ldquo;How we celebrate Deepavali in Singapore&rdquo;, Chinese New Year etiquette for colleagues, National Day for new PRs, year-end away from
          home, the ITR deadline for NRIs). Posts go out 3 to 10 days before each event, plus one on the day for the biggest. Festival dates that move each year are
          checked, never guessed, and your visual rules apply.
        </p>
        {comingEvents.length > 0 && (
          <ul className="mt-3 space-y-1 text-sm">
            {comingEvents.map((event) => (
              <li key={`${event.name}-${event.when}`}>
                <span className="font-medium">{event.name}</span> <span className="text-muted">· {/^\d{4}-\d{2}-\d{2}$/.test(event.when) ? new Date(`${event.when}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : event.when}</span>
              </li>
            ))}
          </ul>
        )}
        <p className="hint mt-2">
          {fromCalendars
            ? "Dates come by themselves from the public holiday calendars for India, Hindu festivals and Singapore, every year (nothing to update). Muslim festivals are left out, as you asked."
            : "The holiday calendars could not be read just now, so the built-in list is shown; dates are checked when each post is written."}
        </p>
        <form action={saveSeasonalEvents} className="mt-3 flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="enabled" defaultChecked={seasonalOn} disabled={active.role !== "owner"} />
            Add festival and event posts to each month&apos;s plan
          </label>
          {active.role === "owner" && <button className="btn-secondary">Save</button>}
        </form>
      </section>

      <section className="card mb-6" id="hindi">
        <h2 className="text-lg font-semibold">Hindi videos</h2>
        <p className="hint mt-1">
          Hindi versions of your best approved English videos: adapted into natural spoken Hindi in Devanagari (keeping the English words
          people say, like “AI agent”), with the Hindi voice, Hindi captions and cover. Each goes through the same reviews and waits for
          your approval.
        </p>
        <form action={saveHindiVersions} className="mt-3 flex flex-wrap items-end gap-3">
          <div>
            <label className="label" htmlFor="hindiPerWeek">Hindi versions a week</label>
            <select className="input w-auto" id="hindiPerWeek" name="perWeek" defaultValue={String(hindiPerWeek)} disabled={active.role !== "owner"}>
              {[0, 1, 2, 3, 4, 7].map((n) => (
                <option key={n} value={n}>{n === 0 ? "None" : n === 2 ? "2 (recommended)" : String(n)}</option>
              ))}
            </select>
          </div>
          {active.role === "owner" && <button className="btn-secondary">Save</button>}
        </form>
      </section>

      <section className="card mb-6" id="questions">
        <h2 className="text-lg font-semibold">Questions about your life</h2>
        <p className="hint mt-1">
          The AI never invents your experiences. When a post would need your own story and it is not in your Personal knowledge, it can
          either ask you a few short questions (with suggested answers) or write the post as an honest general guide instead.
        </p>
        <form action={savePersonalQuestions} className="mt-3 space-y-2">
          <label className="flex items-start gap-2 text-sm">
            <input type="radio" name="mode" value="never" defaultChecked={questionMode === "never"} disabled={active.role !== "owner"} className="mt-1" />
            <span>
              <span className="font-medium">Never ask.</span> Every post is written from your Personal knowledge and public
              facts. A topic that would need your own story or test becomes an honest general post with a fitting title (for example
              “What newcomers miss most at year-end”, “How to test a free AI tool yourself”).
            </span>
          </label>
          <label className="flex items-start gap-2 text-sm">
            <input type="radio" name="mode" value="essential" defaultChecked={questionMode === "essential"} disabled={active.role !== "owner"} className="mt-1" />
            <span>
              <span className="font-medium">Ask only about posts titled as my own story (recommended).</span> A post whose title is about you
              (“My first weeks…”, “I tested…”) may ask a few short questions, once, when the answer is not in your Personal knowledge.
              Every other post is general and never asks.
            </span>
          </label>
          {active.role === "owner" && <button className="btn-secondary">Save</button>}
        </form>
      </section>

      <section className="card mb-6" id="knowledge-search">
        <h2 className="text-lg font-semibold">Personal knowledge search</h2>
        <p className="hint mt-1">
          You have {factCount.toLocaleString("en-SG")} confirmed facts. Up to {RETRIEVAL_THRESHOLD} every post is given all of them; past that, each post
          gets your core profile, your boundaries and the facts that match it by topic and words. Meaning search adds the facts closest
          in meaning (“the year I arrived” finds “moved in 2019”), using a free NVIDIA model to make a fingerprint of each fact.
        </p>
        {!vectorReady && (
          <p className="mt-2 rounded-lg border border-warn px-3 py-2 text-sm">
            Needs one database step before it can run: in Supabase → SQL Editor, paste and run the file{" "}
            <span className="font-mono">supabase/migrations/0032_knowledge_vectors.sql</span>. Until then it stays off, and nothing else changes.
          </p>
        )}
        {vectorReady && <p className="hint mt-2">Fingerprints made: {embeddedCount.toLocaleString("en-SG")} of {factCount.toLocaleString("en-SG")} facts.</p>}
        <form action={saveVectorMode} className="mt-3 space-y-2">
          {([
            ["auto", `Automatic (recommended): switches on by itself at ${VECTOR_AUTO_AT.toLocaleString("en-SG")} facts`],
            ["on", "On now: each post is given the facts closest in meaning, whatever the number"],
            ["off", "Off: topics and words only"],
          ] as const).map(([value, label]) => (
            <label key={value} className="flex items-start gap-2 text-sm">
              <input type="radio" name="vectors" value={value} defaultChecked={vectorMode === value} disabled={active.role !== "owner"} className="mt-1" />
              <span>{label}</span>
            </label>
          ))}
          {active.role === "owner" && <button className="btn-secondary">Save</button>}
        </form>
      </section>

      <section className="card mb-6" id="collaborators">
        <h2 className="text-lg font-semibold">Collaborators</h2>
        <p className="hint mt-1">
          Another creator or account that shares chosen posts, for example only the posts in your NRI life and Singapore pillars. Fill in
          only the channels you want; the rest are left alone. What each channel allows:
        </p>
        <ul className="hint mt-1 list-disc space-y-1 pl-5">
          <li><span className="font-medium">Instagram</span>: a “Collab” post on reels, carousels and image posts, up to 3 accounts. They accept the invite in Instagram and the post then shows on both profiles.</li>
          <li><span className="font-medium">Facebook</span>: their Page is invited to share the video. It needs the Page ID (on the Page: About → Page transparency). They accept on their Page. Videos only; at most 10 invitations a day.</li>
          <li>
            <span className="font-medium">YouTube</span>: their @handle is written in the description by itself. A “Collab” can only be added by hand in
            YouTube Studio; reminders for it in Needs me are {collabReminders ? "on" : "off"}.{" "}
            {active.role === "owner" && (
              <form action={setCollabReminders.bind(null, !collabReminders)} className="inline">
                <button className="font-medium text-accent hover:underline">{collabReminders ? "Turn reminders off" : "Turn reminders on"}</button>
              </form>
            )}
          </li>
          <li><span className="font-medium">LinkedIn</span>: has no collaborator posts; their name is added at the end of the text.</li>
        </ul>
        {collabsDone.length > 0 && (
          <details className="mt-3 rounded-lg border border-border px-3 py-2 text-sm">
            <summary className="cursor-pointer font-medium">YouTube videos you ticked off in the last 30 days ({collabsDone.length})</summary>
            <p className="hint mt-1">
              Ticked off without sending the invite link? Put one back on Needs me, paste its invite link there, and it goes into the WhatsApp message.
            </p>
            <ul className="mt-2 space-y-1.5">
              {collabsDone.map((c) => (
                <li key={c.videoId} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <Link href={`/content/${c.contentId}`} className="min-w-0 hover:underline">{c.title}</Link>
                  <span className="hint text-xs">{c.who ? `${c.who} · ` : ""}ticked off {new Date(c.doneAt).toLocaleDateString("en-SG", { day: "numeric", month: "short" })}</span>
                  <ReopenCollabButton videoId={c.videoId} />
                </li>
              ))}
            </ul>
          </details>
        )}
        <form action={saveCollaborators} className="mt-4 space-y-4">
          <CollaboratorRows saved={collaborators} pillars={pillars} disabled={active.role !== "owner"} max={MAX_COLLABORATORS} />
          {active.role === "owner" && (
            <div className="flex flex-wrap gap-2">
              <button className="btn">Save collaborators</button>
              {collaborators.length > 0 && (
                <button className="btn-secondary" formAction={checkCollaboratorsAction}>
                  Check these accounts
                </button>
              )}
            </div>
          )}
          <p className="hint">Check these accounts asks Instagram, Facebook and YouTube, through your connected accounts, whether each account exists and can take a collaboration. Nothing is posted and nobody is notified. Save first if you changed anything.</p>
        </form>
        {collabCheck && (
          <div className="mt-4 rounded-lg border border-border px-3 py-2 text-sm">
            <p className="font-medium">Last check ({new Date(collabCheck.at).toLocaleString("en-SG", { dateStyle: "medium", timeStyle: "short" })})</p>
            <ul className="mt-1 space-y-1">
              {collabCheck.lines.map((l, i) => (
                <li key={i} className={l.ok ? "text-ok" : "text-danger"}>
                  {l.ok ? "✓" : "✗"} {l.name}, {l.channel}: <span className="text-text">{l.detail}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      <section className="card mb-6" id="technical">
        <h2 className="text-lg font-semibold">Technical track</h2>
        <p className="hint mt-1">
          Every month the campaign suggestions include one technical campaign that explains how AI systems are built. The app follows
          technical news every day (AI agents, LLMs, RAG, vector databases, LangGraph, MCP, AI engineering, open-source models; see
          Brand Brain → Research, sources starting “Tech:”) and picks what is new and useful from it. The list below is a starting point,
          not a limit: three of its topics are suggested each month, in turn. Next month&apos;s starting topics: {nextTechTopics.join(" · ")}.
        </p>
        <form action={saveTechTopics} className="mt-3 space-y-2">
          <label className="label" htmlFor="topics">Topics, one per line</label>
          <textarea id="topics" name="topics" className="input" rows={8} defaultValue={techTopics.join("\n")} disabled={active.role !== "owner"} />
          {active.role === "owner" && <button className="btn-secondary">Save the technical topics</button>}
        </form>
      </section>

      <section className="card mb-6" id="posting">
        <h2 className="text-lg font-semibold">Posting schedule</h2>
        <p className="hint mt-1">
          When your posts go out. Times are in your audience&apos;s time zone, not yours. A post scheduled to publish takes the
          first free time on its day, and a planned month only uses the days you tick.
        </p>
        {scheduleError ? (
          <p role="alert" className="mt-3 rounded-lg border border-warn px-4 py-3 text-sm">
            To change these, run migration <code>0027_posting_schedule.sql</code> in Supabase. Until then the times below are used.
          </p>
        ) : null}
        <form action={savePostingSchedule} className="mt-3 space-y-4">
          <fieldset disabled={active.role !== "owner" || Boolean(scheduleError)} className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="label" htmlFor="ps_zone">Audience time zone</label>
                <select className="input" id="ps_zone" name="timezone" defaultValue={knownZone ? schedule.timezone : ""}>
                  {!knownZone && <option value="">Other (typed on the right)</option>}
                  {COMMON_ZONES.map((z) => (
                    <option key={z.zone} value={z.zone}>{z.label}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="label" htmlFor="ps_zone_other">Or another zone (optional)</label>
                <input className="input" id="ps_zone_other" name="timezone_other" defaultValue={knownZone ? "" : schedule.timezone} placeholder="e.g. Asia/Karachi" maxLength={64} />
              </div>
            </div>
            <div>
              <p className="label">Days to post on</p>
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                {[1, 2, 3, 4, 5, 6, 0].map((d) => (
                  <label key={d} className="flex items-center gap-1.5 text-sm">
                    <input type="checkbox" name="days" value={d} defaultChecked={schedule.days.includes(d)} /> {DAY_NAMES[d]}
                  </label>
                ))}
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="label" htmlFor="ps_weekday">Weekday times (best first)</label>
                <input className="input" id="ps_weekday" name="weekday_times" defaultValue={schedule.weekdayTimes.join(", ")} placeholder="20:00, 13:00, 08:30" />
              </div>
              <div>
                <label className="label" htmlFor="ps_weekend">Weekend times (best first)</label>
                <input className="input" id="ps_weekend" name="weekend_times" defaultValue={schedule.weekendTimes.join(", ")} placeholder="11:00, 20:00" />
              </div>
            </div>
            {active.role === "owner" && !scheduleError && <button className="btn">Save posting schedule</button>}
          </fieldset>
        </form>
        <p className="mt-3 text-sm">
          <span className="font-medium">Most posts in a day:</span> {schedule.weekdayTimes.length} on weekdays and {schedule.weekendTimes.length} at weekends — one post per time above, never two at the same time.
          A post scheduled for a day whose times are all taken goes out at the next free time (usually the next day). To post less, remove times (for example, keep only 20:00).
        </p>
        {nextSlots.length > 0 && (
          <p className="mt-3 text-sm">
            Next posting times: <span className="font-medium">{nextSlots.map((at) => formatInZone(at, schedule.timezone)).join(" · ")}</span>{" "}
            <span className="text-muted">({zoneLabel(schedule.timezone)})</span>
          </p>
        )}
        <p className="hint mt-2">
          The starting times suit an audience in India: the evening when most people are on their phones, the lunch break, and
          the morning commute, with a later start at weekends. They are sensible starting points rather than measurements of
          your audience, so change them as your own results come in. Type times as 20:00 or 8 pm, separated by commas.
        </p>
      </section>

      <section className="card mb-6" id="voice">
        <h2 className="text-lg font-semibold">Voice</h2>
        <p className="hint mt-1">
          The voice that reads your videos. Press Play to hear each one, choose one for English and one for Hindi, then save.
          {azureOn
            ? " Azure's voice is set up and is used first; the choice here is used whenever Azure cannot record."
            : " It is the built-in voice: free, recorded by the worker, with no account needed."}
        </p>
        <form action={saveVoiceChoice} className="mt-3 space-y-5">
          <fieldset disabled={active.role !== "owner"} className="space-y-5">
            {(["English", "Hindi"] as const).map((language) => (
              <div key={language}>
                <p className="label">{language === "English" ? "For posts in English" : "For posts in Hindi"}</p>
                <ul className="divide-y divide-border rounded-lg border border-border">
                  {voicesFor(language).map((voice) => (
                    <li key={voice.key} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2">
                      <label className="flex min-w-0 flex-1 items-start gap-2 text-sm">
                        <input type="radio" name={language === "English" ? "voice_en" : "voice_hi"} value={voice.key} defaultChecked={(language === "English" ? chosenEnglish : chosenHindi) === voice.key} className="mt-1" />
                        <span className="min-w-0">
                          <span className="font-medium">{voice.label}</span>
                          <span className="hint block">{voice.note}</span>
                        </span>
                      </label>
                      {voice.seconds > 0 && <MusicPreview src={voiceSampleUrl(voice.key)} title={voice.label} seconds={voice.seconds} />}
                      {voice.key === OWN_VOICE_KEY && (
                        <div className="w-full space-y-2 pl-6 text-sm">
                          <label className="block">
                            <span className="label">The recording of your voice</span>
                            <select name="own_voice_asset" className="input" defaultValue={identity.ownVoiceAssetId ?? ""}>
                              <option value="">Choose an audio file from the Media library</option>
                              {recordings.map((r) => (
                                <option key={r.id} value={r.id}>{r.title}</option>
                              ))}
                            </select>
                          </label>
                          <label className="flex items-start gap-2">
                            <input type="checkbox" name="own_voice_consent" className="mt-1" defaultChecked={Boolean(identity.ownVoiceAssetId)} />
                            <span>The voice in this recording is my own, or one I have clear permission to use.</span>
                          </label>
                          <details>
                            <summary className="cursor-pointer font-medium text-accent">One-time setup for your own voice (about 10 minutes)</summary>
                            <ol className="mt-2 list-decimal space-y-1 pl-5">
                              <li>Record 20 to 30 seconds of yourself speaking naturally in a quiet room (your phone&apos;s voice recorder is fine), and upload the file in Brand Brain → Media library.</li>
                              <li>Create a free account at huggingface.co, open the page huggingface.co/kyutai/pocket-tts while signed in, and press the button that accepts its terms.</li>
                              <li>On huggingface.co open Settings → Access Tokens → Create new token → type “Read” → copy the token (it starts with hf_).</li>
                              <li>On GitHub open your creator-engine repository → Settings → Secrets and variables → Actions → New repository secret → name <code>HF_TOKEN</code>, value the token → Add secret.</li>
                              <li>Back here: choose “My own voice”, pick your recording above, tick the box and press Save voice.</li>
                            </ol>
                            <p className="hint mt-2">Until all five steps are done, posts are recorded with the built-in engine&apos;s standard voice, so nothing stops working. Hindi posts keep their Hindi voice: this engine speaks English only.</p>
                          </details>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
            {active.role === "owner" && <button className="btn">Save voice</button>}
          </fieldset>
        </form>
        <p className="hint mt-2">
          The built-in engine has no voice trained on Indian English. Its “Indian” voices are Hindi speakers reading English,
          and the blends mix one of them with a British voice for crisper words, so judge them by ear. The “second engine”
          voices come from Pocket TTS, another free engine. “My own voice” copies your voice from a short recording, which is
          the only way here to get your own accent. If the chosen voice cannot be recorded for any reason, the built-in
          engine&apos;s standard voice is used, so a post is never left without one.
        </p>
        <p className="hint mt-2">
          “Hindi and Hinglish, female (Inaya)” is Indus Pocket TTS by Indus Labs (model weights under CC-BY-4.0, derived from
          Kyutai&apos;s Pocket TTS). It was trained on everyday spoken Hindi with English words mixed in, so it suits posts
          written that way: Hindi in Devanagari, English words in Latin letters. It needs no account. In Hindi, a speaker&apos;s
          own verbs differ for a man and a woman (दिखाऊँगा, दिखाऊँगी): every Hindi script is matched to the voice chosen here
          before it is recorded, so a female voice never reads a man&apos;s wording.
        </p>
      </section>

      <PresenterSettingsCard presenter={identity.presenter} recordings={recordings} videos={ownVideos} pictures={(pictureRows ?? []) as LibraryPicture[]} colors={coverColors} isOwner={active.role === "owner"} timezone={active.timezone} />

      <section className="card mb-6">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">Background work</h2>
          <span className={`badge ${autoStart ? "border-accent text-accent" : "border-warn text-warn"}`}>{autoStart ? "Starts by itself" : "Waits for a timer"}</span>
        </div>
        <p className="hint">
          {autoStart
            ? "Videos and slide images are started the moment they are needed, and usually arrive within a few minutes."
            : "Videos and slide images are made when the worker next runs. To have them start at once, add a GitHub token as GITHUB_DISPATCH_TOKEN in Vercel (the setup checklist has the steps), then redeploy."}
        </p>
      </section>

      <section className="card mb-6" id="public">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">Public pages</h2>
          <span className={`badge ${publicGaps.length === 0 ? "border-accent text-accent" : "border-warn text-warn"}`}>{publicGaps.length === 0 ? "Complete" : "Not complete"}</span>
        </div>
        <p className="hint">
          Three pages can be read without signing in: the{" "}
          <a href="/welcome" target="_blank" rel="noreferrer" className="font-medium text-accent">home page</a>, the{" "}
          <a href="/policy" target="_blank" rel="noreferrer" className="font-medium text-accent">privacy policy</a> and the{" "}
          <a href="/terms" target="_blank" rel="noreferrer" className="font-medium text-accent">terms of use</a>. Google reads them before an app that
          connects to YouTube may leave “Testing”. Nothing here is needed while your Google project stays in Testing.
        </p>
        <form action={savePublicPages} className="mt-3 space-y-3">
          <fieldset disabled={active.role !== "owner"} className="space-y-3">
            <div>
              <label className="label" htmlFor="app_name">Name shown on the public pages</label>
              <input className="input" id="app_name" name="app_name" maxLength={80} defaultValue={publicSite.appName} placeholder={publicName} />
              <p className="hint mt-1">Leave empty to use “{publicName}”. Enter exactly the same name as the app name on Google&apos;s Branding page.</p>
            </div>
            <div>
              <label className="label" htmlFor="operator">Who runs this app (a person or business name)</label>
              <input className="input" id="operator" name="operator" maxLength={80} defaultValue={publicSite.operator} placeholder={active.name} />
            </div>
            <div>
              <label className="label" htmlFor="contact_email">Contact email for privacy questions</label>
              <input className="input" id="contact_email" name="contact_email" type="email" maxLength={250} defaultValue={publicSite.contactEmail} placeholder="you@example.com" />
              <p className="hint mt-1">It is shown on the public pages, so use an address you are happy to make public.</p>
            </div>
            <div>
              <label className="label" htmlFor="google_verification">Google Search Console code</label>
              <input className="input" id="google_verification" name="google_verification" maxLength={300} defaultValue={publicSite.googleVerification} placeholder="<meta name=&quot;google-site-verification&quot; content=&quot;…&quot; />" />
              <p className="hint mt-1">
                Proves to Google that this address is yours. In Search Console add a property of the type “URL prefix” for this
                app&apos;s address, choose the method “HTML tag”, and paste the line it shows here. Save, then press Verify there.
              </p>
            </div>
            {active.role === "owner" && <button className="btn">Save public pages</button>}
          </fieldset>
        </form>
        {publicGaps.length > 0 && <p className="hint mt-2">Still missing for Google&apos;s review: {publicGaps.join("; ")}.</p>}
      </section>

      <section className="card" id="address">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">This app&apos;s web address</h2>
          <span className="badge">{saved ? "Set" : "Not set"}</span>
        </div>
        <p className="hint">
          The app answers at two addresses. The <span className="font-medium text-text">main address</span> is the one you and your
          audience use (your own domain). The <span className="font-medium text-text">backup address</span> is the Vercel one: it keeps
          working if your own domain is ever down, and the background workers use it. Pages and sign-in follow whichever address you
          open the app on; signing in to YouTube, Facebook, Instagram or LinkedIn works on both once both return addresses are
          registered with that service (the list below).
        </p>
        {error ? (
          <p role="alert" className="mt-3 rounded-lg border border-warn px-4 py-3 text-sm">
            This setting needs a database update that has not been applied yet (migration 0006). Nothing else is affected.
          </p>
        ) : (
          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <form action={saveAppUrl} className="space-y-2 rounded-lg border border-border p-3">
              <p className="text-sm font-semibold">Main address</p>
              <p className="text-sm">
                Now: <span className="font-semibold">{addresses.main ?? "not set"}</span>{" "}
                {mainCheck && <span className={mainCheck.ok ? "text-accent" : "text-danger"}>{mainCheck.ok ? "· answers" : `· not answering: ${mainCheck.reason}`}</span>}
              </p>
              <label className="label" htmlFor="app_url">New main address</label>
              <input className="input" id="app_url" name="app_url" defaultValue={saved ?? here} placeholder="https://social.example.com" required disabled={!isOwner} />
              {isOwner ? (
                <div className="flex flex-wrap gap-2">
                  <UseCurrentAddress inputId="app_url" />
                  <button className="btn">Save the main address</button>
                </div>
              ) : (
                <p className="hint">Only a brand owner can change this.</p>
              )}
            </form>
            <form action={saveBackupUrl} className="space-y-2 rounded-lg border border-border p-3">
              <p className="text-sm font-semibold">Backup address (always works; the workers use it)</p>
              <p className="text-sm">
                Now: <span className="font-semibold">{addresses.backup ?? "not set"}</span>{" "}
                {backupCheck && <span className={backupCheck.ok ? "text-accent" : "text-danger"}>{backupCheck.ok ? "· answers" : `· not answering: ${backupCheck.reason}`}</span>}
              </p>
              <label className="label" htmlFor="backup_url">New backup address</label>
              <input className="input" id="backup_url" name="backup_url" defaultValue={addresses.backup ?? (here.endsWith(".vercel.app") ? here : "")} placeholder="https://your-project.vercel.app" required disabled={!isOwner} />
              {isOwner ? (
                <div className="flex flex-wrap gap-2">
                  <UseCurrentAddress inputId="backup_url" />
                  <button className="btn-secondary">Save the backup address</button>
                </div>
              ) : (
                <p className="hint">Only a brand owner can change this.</p>
              )}
            </form>
          </div>
        )}
        <p className="hint mt-2">Each address is saved only once the app answers there, so a mistake cannot break jobs or links.</p>

        <details className="mt-6">
          <summary className="cursor-pointer font-semibold">Where these addresses are entered outside the app</summary>
          <p className="hint mt-2">
            Enter each value exactly as shown. Where two values are listed, add both: then signing in works on either address. Do not
            set one address to redirect to the other.
          </p>
          <ul className="mt-3 space-y-3">
            {outside.map((item) => (
              <li key={`${item.where}-${item.what}`} className="rounded-lg border border-border px-3 py-2">
                <p className="text-sm font-semibold">{item.where}</p>
                <p className="hint">{item.what}</p>
                <ul className="mt-1 space-y-1">
                  {item.values.map((value) => (
                    <li key={value}>
                      <CopyValue value={value} />
                    </li>
                  ))}
                </ul>
                {item.note && <p className="hint mt-1 text-xs">{item.note}</p>}
              </li>
            ))}
          </ul>
        </details>
      </section>
    </div>
  );
}

import type { Metadata } from "next";
import Link from "@/components/app-link";
import type { ReactNode } from "react";
import { getActiveBrand } from "@/lib/brand";
import { OWNER_GUIDE_PARTS, OwnerGuide } from "@/components/guide/owner-guide";

export const metadata: Metadata = { title: "Guide" };

// How the whole system works, in one place: the flow of a post, what each
// menu is for, how footage is edited, the voices and pictures, who does what,
// and where to look when something seems stuck. It describes how the system
// behaves; what is working right now is on the System check page.

function Table({ head, rows, min = 640 }: { head: string[]; rows: ReactNode[][]; min?: number }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm" style={{ minWidth: min }}>
        <thead>
          <tr className="border-b border-border">
            {head.map((h) => (
              <th key={h} scope="col" className="px-3 py-2 text-xs font-semibold uppercase tracking-wide text-muted">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, r) => (
            <tr key={r} className="border-b border-border align-top last:border-b-0">
              {row.map((cell, c) => (
                <td key={c} className="px-3 py-2">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} className="card mb-6 scroll-mt-4">
      <h2 className="mb-3 text-lg font-semibold">{title}</h2>
      <div className="space-y-3">{children}</div>
    </section>
  );
}

const B = ({ children }: { children: ReactNode }) => <strong className="font-semibold">{children}</strong>;

// The flow of one post, drawn in three rows: you, the app, the worker.
type Box = { x: number; y: number; title: string; sub: string; kind: "you" | "system" | "dash"; h?: number };
const BOXES: Box[] = [
  { x: 120, y: 60, title: "Set up once", sub: "brand, keys, kit", kind: "you" },
  { x: 300, y: 60, title: "Approve the plan", sub: "once a month", kind: "you" },
  { x: 660, y: 60, title: "Approve each post", sub: "5 minutes a day", kind: "you" },
  { x: 1010, y: 60, title: "Your channels", sub: "your accounts", kind: "dash" },
  { x: 120, y: 212, title: "Research", sub: "daily", kind: "system" },
  { x: 300, y: 212, title: "Plan the month", sub: "1st of each month", kind: "system" },
  { x: 480, y: 212, title: "Write and review", sub: "two AI models", kind: "system" },
  { x: 840, y: 212, title: "Schedule", sub: "your posting times", kind: "system" },
  { x: 1010, y: 212, title: "Publish", sub: "at the post's time", kind: "system" },
  { x: 300, y: 282, title: "Ready-made library", sub: "and evergreen bank", kind: "dash", h: 42 },
  { x: 480, y: 378, title: "Record the voice", sub: "built-in voice", kind: "system" },
  { x: 660, y: 378, title: "Video or slides", sub: "captions and music", kind: "system" },
];
const EDGES: { points: string; dashed?: boolean }[] = [
  { points: "195,116 195,210" },
  { points: "270,240 298,240" },
  { points: "375,212 375,118" },
  { points: "450,88 520,88 520,210" },
  { points: "450,303 500,303 500,270", dashed: true },
  { points: "590,268 590,376" },
  { points: "630,406 658,406" },
  { points: "735,378 735,118" },
  { points: "810,88 915,88 915,210" },
  { points: "990,240 1008,240" },
  { points: "1085,212 1085,118" },
];
const EDGE_LABELS: { x: number; y: number; text: string }[] = [
  { x: 203, y: 194, text: "brand rules" },
  { x: 383, y: 194, text: "proposes" },
  { x: 528, y: 194, text: "approved plan" },
  { x: 458, y: 320, text: "if no AI" },
  { x: 598, y: 322, text: "script" },
  { x: 743, y: 300, text: "video or slides, to review" },
  { x: 923, y: 194, text: "approved" },
  { x: 1093, y: 194, text: "posts" },
];

function FlowDiagram() {
  const font = "inherit";
  return (
    <figure>
      <div className="overflow-x-auto">
        <svg
          viewBox="0 0 1180 470"
          role="img"
          className="h-auto w-full"
          style={{ minWidth: 860 }}
          aria-label="Flow of one post through the system. You set up the brand once. The app researches daily and plans the month. You approve the plan. The app writes and reviews each post, using the ready-made library when no AI model answers. The worker records the voice, then builds the video or draws the slides. You approve each post. The app schedules it at one of your posting times and publishes it to your channels."
        >
          <defs>
            <marker id="guide-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse">
              <path d="M0 0 L10 5 L0 10 z" style={{ fill: "var(--text)" }} />
            </marker>
            <marker id="guide-arrow-muted" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse">
              <path d="M0 0 L10 5 L0 10 z" style={{ fill: "var(--muted)" }} />
            </marker>
          </defs>
          {[
            { y: 20, h: 118, label: "YOU", note: "" },
            { y: 148, h: 186, label: "THE APP", note: "A timer wakes it every 10 minutes" },
            { y: 344, h: 112, label: "THE WORKER", note: "Started by the app when there is work" },
          ].map((lane) => (
            <g key={lane.label}>
              <rect x={10} y={lane.y} width={1160} height={lane.h} rx={10} style={{ fill: "var(--surface-2)" }} />
              <text x={26} y={lane.y + 22} style={{ fill: "var(--muted)", font: `600 11px ${font}`, letterSpacing: "0.08em" }}>
                {lane.label}
              </text>
              {lane.note && (
                <text x={26} y={lane.y + lane.h - 14} style={{ fill: "var(--muted)", font: `400 11px ${font}` }}>
                  {lane.note}
                </text>
              )}
            </g>
          ))}
          {EDGES.map((edge) => (
            <polyline
              key={edge.points}
              points={edge.points}
              markerEnd={`url(#${edge.dashed ? "guide-arrow-muted" : "guide-arrow"})`}
              style={{ fill: "none", stroke: edge.dashed ? "var(--muted)" : "var(--text)", strokeWidth: 1.5, strokeDasharray: edge.dashed ? "5 4" : undefined }}
            />
          ))}
          {BOXES.map((box) => {
            const height = box.h ?? 56;
            return (
              <g key={`${box.x}-${box.y}`}>
                <rect
                  x={box.x}
                  y={box.y}
                  width={150}
                  height={height}
                  rx={8}
                  style={{
                    fill: box.kind === "you" ? "color-mix(in srgb, var(--accent) 14%, var(--surface))" : "var(--surface)",
                    stroke: box.kind === "you" ? "var(--accent)" : box.kind === "dash" ? "var(--muted)" : "var(--border)",
                    strokeWidth: 1.5,
                    strokeDasharray: box.kind === "dash" ? "5 4" : undefined,
                  }}
                />
                <text x={box.x + 75} y={box.y + (height === 56 ? 24 : 18)} textAnchor="middle" style={{ fill: "var(--text)", font: `600 ${height === 56 ? 13 : 12}px ${font}` }}>
                  {box.title}
                </text>
                <text x={box.x + 75} y={box.y + (height === 56 ? 42 : 33)} textAnchor="middle" style={{ fill: "var(--muted)", font: `400 11px ${font}` }}>
                  {box.sub}
                </text>
              </g>
            );
          })}
          {EDGE_LABELS.map((label) => (
            <text key={label.text} x={label.x} y={label.y} style={{ fill: "var(--muted)", font: `400 11px ${font}` }}>
              {label.text}
            </text>
          ))}
        </svg>
      </div>
      <figcaption className="hint mt-2">
        One post, from brief to published. Blue boxes are your steps; dashed boxes are a stand-in or a destination. You touch a post
        twice: when the month&apos;s plan is proposed and when the finished post waits for approval. If no AI model answers, a reviewed
        post from your evergreen bank or the ready-made library takes the slot, so the schedule is never empty. On a narrow screen the
        diagram scrolls sideways.
      </figcaption>
    </figure>
  );
}

const CONTENTS: [string, string][] = [
  ["flow", "The whole flow"],
  ["menu", "The menu"],
  ["planning", "How a month gets planned"],
  ["stages", "Who does what"],
  ["footage", "Editing your own footage"],
  ["voices", "Voices"],
  ["pictures", "Pictures in videos"],
  ["covers", "Channel covers and profile texts"],
  ["models", "When an AI model fails"],
  ["checking", "Checking the system"],
  ["stuck", "If something looks stuck"],
  ["where", "Where each part runs"],
  ["sources", "Where voices, pictures and music come from"],
];

export default async function GuidePage() {
  // Parts 2 and 3 (clients) exist only in the owner's own installation, for its owner.
  const owner = (await getActiveBrand()).role === "owner";
  const parts = owner ? OWNER_GUIDE_PARTS : [];
  return (
    <div className="max-w-5xl">
      <h1 className="mb-1 text-2xl font-bold">Guide</h1>
      <p className="hint mb-4">
        How the system works, from a brief to a published post. For what is working right now, open{" "}
        <Link href="/system-check" className="font-medium text-accent">
          System check
        </Link>
        .
      </p>

      <nav aria-label="On this page" className="card mb-6 space-y-3">
        <div>
          <p className="mb-1 text-sm font-semibold">{parts.length > 0 ? "Part 1 — How to use this system" : "How to use this system"}</p>
          <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
            {CONTENTS.map(([id, title]) => (
              <li key={id}>
                <a href={`#${id}`} className="text-accent">
                  {title}
                </a>
              </li>
            ))}
          </ul>
        </div>
        {parts.length > 0 && (
          <div>
            <p className="mb-1 text-sm font-semibold">Your clients</p>
            <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
              {parts.map((p) => (
                <li key={p.id}>
                  <a href={`#${p.id}`} className="text-accent">
                    {p.title}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        )}
      </nav>

      {parts.length > 0 && <h2 className="mb-3 mt-2 text-xl font-bold">Part 1 — How to use this system</h2>}

      <Section id="flow" title="The whole flow">
        <p className="text-sm">
          Read it left to right. The top row is you, the middle row is the app, the bottom row is the worker that needs video software. An
          arrow that crosses a row is a hand-over.
        </p>
        <FlowDiagram />
      </Section>

      <Section id="menu" title="The menu, and where you work day to day">
        <Table
          head={["Menu", "What it is for", "How often you open it"]}
          rows={[
            [<B key="m">Posts</B>, "Every post on one calendar: planned, being written, waiting for you, approved, published. You review and approve here.", "Daily"],
            [<B key="m">Campaigns</B>, "What the posts are about. The AI suggests themes for the coming weeks; accepting one puts its posts on dates in Posts and starts writing them.", "Monthly, or whenever the calendar looks thin"],
            [<B key="m">Channels</B>, "The accounts posts go out to: YouTube, Facebook, Instagram, LinkedIn. Connect once.", "Once"],
            [<B key="m">Brand Brain</B>, "What the system knows about your brand: Constitution, pillars, Brand Kit, channel covers, playbook, media library, evergreen bank, research.", "Rarely"],
            [<B key="m">AI Gateway</B>, "The AI providers and models that research, write and review, and which is tried first.", "When adding a provider"],
            [<B key="m">Settings</B>, "Posting days and times, the voice, the app's address.", "Rarely"],
            [<B key="m">System check</B>, "Whether every part is working, a start-to-end test, and a check of the voice engines.", "When in doubt"],
          ]}
        />
      </Section>

      <Section id="planning" title="How a month gets planned">
        <p className="text-sm">
          <B>Campaigns → Ask AI for new suggestions</B> is the normal route, and the hands-off one. The AI reads your Brand Brain, the latest
          research and what you already posted, then proposes campaigns with dates and starting ideas. It does this by itself on the 1st
          of each month; the button asks for more at any time.
        </p>
        <p className="text-sm">
          What arrives each month is a list of <B>suggestions</B>, not campaigns. Nothing is created until you press{" "}
          <B>Accept and create campaign</B> on one. You can accept one, several or none, and dismiss the rest. Accepting creates the
          campaign, puts its posts on dates and starts writing them. If you accept nothing, no posts are planned for that month.
        </p>
        <p className="text-sm">
          <B>Posts → Fill this month from your idea library</B> uses no AI for the planning. It takes ideas that are already saved (from
          Research, typed in by you, or left over from a campaign), spreads them across the month by pillar share and posting days, and
          starts writing them. It only appears when the month has no dated posts yet, and with an empty idea library it plans nothing.
        </p>
      </Section>

      <Section id="stages" title="Stage by stage: who does what">
        <Table
          min={820}
          head={["", "Stage", "What the app does by itself", "What you do", "When"]}
          rows={[
            ["1", <B key="s">Brand Brain</B>, "Holds your Constitution, content pillars, Brand Kit, writing playbook and posting schedule. Every later stage reads them.", "Change it only when the brand changes.", "Once"],
            ["2", <B key="s">Research</B>, "Collects new items from your sources and keeps the useful ones.", "Nothing.", "Daily"],
            ["3", <B key="s">Plan</B>, "Proposes next month's campaigns and spreads posts across your pillars and posting days.", "Accept or dismiss the suggestions in Campaigns.", "1st of each month"],
            ["4", <B key="s">Write and review</B>, "One model writes the hook, script, caption and hashtags. Rule checks and a second model from a different family review it; a weak draft is rewritten. If a model fails, the next is tried, across providers.", "Nothing.", "At once when queued, and every 10 minutes"],
            ["5", <B key="s">Voice</B>, "Records the script in the voice you chose in Settings → Voice, on the worker, with a free open-source engine. A Hindi script is matched to the voice first, so a female voice reads a woman's wording.", "Nothing.", "Straight after writing"],
            ["6", <B key="s">Video or slides</B>, "Short video: vertical 1080×1920, captions a few large words at a time as they are spoken, your watermark, music, and your own clips or AI scene pictures. Carousel or image post: one branded image per slide.", "Nothing.", "A few minutes after the voice"],
            ["7", <B key="s">Approval</B>, "Shows the post with its script, voice, video or slides and a quality score, and sends a notification (the bell).", "Open Posts, review, edit if you wish, press “Approve and lock this version”.", "Daily, about 5 minutes"],
            ["8", <B key="s">Schedule</B>, "Gives the post the first free posting time on its day, from the times saved in Settings.", "Choose the date, or accept the one offered.", "On approval"],
            ["9", <B key="s">Publish</B>, "Uploads to each connected account at the post's time, adds your brand hashtags and sign-off, and records the result: the post's page lists every channel with the time it went out and a link to the live post, and the post turns Published once every channel has it.", "Connected account: nothing. Not connected: open the post, press “Download kit” and post it yourself.", "At the post's time"],
            ["10", <B key="s">Reserve</B>, "Writes extra reviewed posts into the evergreen bank, so there is always something ready for a day when no model answers.", "Nothing.", "Mondays and Thursdays"],
          ]}
        />
      </Section>

      <Section id="footage" title="Editing your own footage">
        <p className="text-sm">
          Upload a video you recorded in{" "}
          <Link href="/brain/media" className="font-medium text-accent">
            Brand Brain → Media library
          </Link>
          , open <B>Make a short from this video</B> on it, choose how it should be edited, and write a sentence or two about what the
          video is and why you recorded it. The worker does the editing and the result waits for your approval in Posts.
        </p>
        <Table
          head={["Your choice", "What the worker does", "AI used"]}
          rows={[
            [<B key="f">Decide for me</B>, "If you are speaking, it keeps your voice. If nobody speaks, it watches the video and narrates it.", "As in the two rows below."],
            [<B key="f">Keep my voice</B>, "Listens to every word. Drops talk about the recording, anything abandoned before “let me start again”, sentences broken off, and a sentence you then said again. Keeps the strongest sentences in the order you said them, cuts the pauses, and puts captions on your own words.", "Speech recognition (free, on the worker), then your writer model chooses the sentences. If no model answers, fixed rules choose."],
            [<B key="f">Watch it and narrate (ignores the sound)</B>, "Cuts the video into its shots. A model that can see looks at a frame from each. Your writer turns what it saw, and what you wrote about the video, into one line per clip. The chosen voice reads the lines, each clip is made to last as long as its line, and captions follow the voice.", "A model that can see, then your writer model."],
            [<B key="f">Clips and music only</B>, "Joins the best shots to music, with no words.", "None."],
          ]}
        />
        <p className="text-sm">
          Whatever you choose, the clips are saved to your library with descriptions, your watermark and music are added, and the post
          waits for your approval.
        </p>
        <p className="text-sm">
          <B>What you write about the video matters most for a narration.</B> The model sees still frames: it knows what is in the picture,
          but not why you filmed it. If no model can look at the frames, the voiceover is written from your note alone and the post says
          so. With no note and nothing seen, or no writer answering, nothing is made up: you get the montage with music, and the post says
          why.
        </p>
        <p className="text-sm">
          <B>To change the words of a narration:</B> open the post, edit the script (keep one paragraph for each clip), save, and press{" "}
          <B>Edit the footage again</B>. Your words are then read over the same clips.
        </p>
        <p className="hint">
          Supabase&apos;s free plan normally accepts files up to 50 MB, which is about 20 to 30 seconds of phone video at full quality. For
          longer footage, connect a storage target under Storage.
        </p>
      </Section>

      <Section id="voices" title="Voices">
        <p className="text-sm">
          Choose one voice for English and one for Hindi in{" "}
          <Link href="/settings#voice" className="font-medium text-accent">
            Settings → Voice
          </Link>
          ; every voice has a sample to play. Four free engines run on the worker, each installed only when a post needs it.
        </p>
        <Table
          head={["Engine", "Used for", "Account needed"]}
          rows={[
            [<B key="v">Built-in (Kokoro)</B>, "English and Hindi; the default.", "No"],
            [<B key="v">Second engine (Pocket TTS)</B>, "Nine more English voices, and a copy of your own voice from a short recording.", "No for its voices. Yes for your own voice: a free Hugging Face token."],
            [<B key="v">Hindi and Hinglish (Indus Pocket TTS, “Inaya”)</B>, "One female voice trained on everyday spoken Hindi with English words mixed in. Hindi in Devanagari, English words in Latin letters.", "No"],
            [<B key="v">Safety net (Piper)</B>, "Records only if the built-in voice cannot.", "No"],
          ]}
        />
        <p className="text-sm">
          In Hindi a speaker&apos;s own verbs differ for a man and a woman (दिखाऊँगा, दिखाऊँगी). The writer is told whose voice will read the
          post, and every Hindi script is matched to the chosen voice again just before it is recorded. Only what the speaker says about
          themselves is changed.
        </p>
        <p className="hint">
          If the chosen voice cannot record for any reason, the built-in engine&apos;s standard voice takes over, so a post is never left
          without a voice. System check → “Check the voice engines” proves each engine on your worker.
        </p>
      </Section>

      <Section id="pictures" title="Pictures in videos">
        <p className="text-sm">
          Every scene gets a picture, from the first of these that can supply one: <B>your own photo or clip</B> when one fits the post;
          an <B>AI picture</B> from Cloudflare&apos;s free daily allowance (enough for roughly a dozen videos a day; it renews at midnight
          UTC, 5:30 am in India); a <B>free stock photograph</B>, searched for by the scene&apos;s topic, when an AI picture cannot be had.
        </p>
        <p className="text-sm">
          Stock photographs come from four free libraries: <B>Pexels</B> and <B>Pixabay</B> once you add their free keys in Vercel
          (setup checklist B2), and <B>Openverse</B> and <B>Wikimedia Commons</B>, which need no account and give only public-domain
          photographs. The app keeps each library&apos;s answer for a day, so the libraries are rarely asked twice, and the post&apos;s page
          lists the photographers. Only if every source fails does a video <B>wait</B>: within the hour when a library only asked the app
          to slow down, otherwise until the AI allowance renews. It says so on the post, builds by itself afterwards, and the post has a{" "}
          <B>Build it now without pictures</B> button.
        </p>
        <p className="hint">
          Every finished video records what each scene shows. If a scene has no picture, the post says so, and System check → “Pictures in
          videos” reports it.
        </p>
      </Section>

      <Section id="covers" title="Channel covers and profile texts">
        <p className="text-sm">
          <Link href="/brain/kit/covers" className="font-medium text-accent">
            Brand Brain → Brand Kit → Channel covers
          </Link>{" "}
          draws the cover images for every channel from your Brand Kit: a YouTube banner, a Facebook cover, an X header, a LinkedIn banner,
          a profile picture, Instagram highlight covers, and the small logo Google&apos;s Branding page asks for. Choose one of three designs,
          adjust the line and the topics, press “Keep these covers in my Brand Kit” so the set is stored with your logo and colours, then
          download each image and upload it where the page says.
        </p>
        <p className="text-sm">
          The same page holds the <B>profile texts</B> each channel asks for: a YouTube channel description and keywords, an Instagram
          bio, a Facebook bio and description, an X bio, a LinkedIn headline and “about”, and a one-line bio for anywhere else. They are
          written from your Brand Kit, each within its platform&apos;s length, with a Copy button for pasting. Your AI writer can draft
          them; each drafted text is checked, and one that gives an email or web address, names another channel, says how often you post or
          claims a number or an award that your kit does not hold is replaced by the kit&apos;s own wording, with the reason shown.
        </p>
        <p className="hint">
          Each service crops its cover differently on phones, computers and televisions. The words and logo sit inside the part every
          device shows, so nothing is cut off.
        </p>
      </Section>

      <Section id="models" title="When an AI model fails">
        <p className="text-sm">
          Every task has an ordered list of models. If one fails, is too slow or is over its free limit, the next is tried, and so on,
          across all your providers. Each answer and each failure is remembered: models that answered recently go first, ones that keep
          failing go to the back and return by themselves when they work again. The models are also asked a one-word question twice a
          day, so this is known before real work arrives. If no model at all answers, the post comes from your evergreen bank or the
          ready-made library, so the schedule is never empty.
        </p>
        <p className="text-sm">
          <Link href="/ai" className="font-medium text-accent">
            AI Gateway
          </Link>{" "}
          → <B>Test every model now</B> shows which answer right now. Agent team → an agent&apos;s <B>Model routing</B> lists your own order
          and then every other switched-on model, which is tried automatically: a model you switch on later joins by itself. Your own
          order comes first, exactly as you set it. Paid models are marked, and are skipped while the monthly AI budget is $0. A
          provider is also skipped for agents that use your personal knowledge unless it is allowed to receive it (the provider&apos;s
          “May receive my personal knowledge”). When a task fails, its message starts with any model of your order that was not
          tried, and why.
        </p>
      </Section>

      <Section id="without-ai" title="What works without AI, and what needs it">
        <p className="text-sm">
          “AI” here means the writing models in the{" "}
          <Link href="/ai" className="font-medium text-accent">
            AI Gateway
          </Link>{" "}
          (Claude, OpenRouter, NVIDIA and the like). Voices, pictures, music and video assembly come from separate free services and
          the video worker, so they keep working when no writing model answers.
        </p>
        <div className="grid gap-4 md:grid-cols-2">
          <div className="rounded-lg border border-border p-4">
            <h3 className="mb-2 font-semibold text-ok">Works without AI</h3>
            <ul className="list-disc space-y-1.5 pl-5 text-sm">
              <li>Signing in, brands, settings, the System check and the nightly database backup.</li>
              <li>Brand Discovery answers, and the Brand Constitution proposal built from them (a template, not a model).</li>
              <li>Writing or editing a post yourself, and approving it.</li>
              <li>
                Writing posts with ChatGPT or any free chat app (a campaign set to “You, with ChatGPT”, Needs me → Scripts to get from ChatGPT, or Posts → Write with ChatGPT): copy a prompt, paste ChatGPT&apos;s reply back. The
                open model on the video worker can also write posts, with no key and no limit (Settings → How posts are written).
              </li>
              <li>The ready-made library and your evergreen bank: posts already written and reviewed, used when no model answers.</li>
              <li>Planning a month from ideas you already have, and adding posts or ideas by hand (writing them still needs AI, below).</li>
              <li>Daily research collection: news and feeds are fetched and listed for you.</li>
              <li>Slide images for carousels and image posts.</li>
              <li>Voiceovers with the built-in voices, including your own recorded voice.</li>
              <li>
                Videos: stock photographs, music, captions, your watermark and the cover image; carousels and image posts go out as images. (AI
                pictures for scenes come from a separate free allowance; when it is used up, stock photographs are used.)
              </li>
              <li>Scheduling, “Publish now”, publishing to YouTube, Instagram, Facebook and LinkedIn, and the Published list.</li>
              <li>Media library, storage, Brand Kit settings and your personal knowledge entries.</li>
              <li>The download kit (video, caption and hashtags in one zip) to post anywhere by hand.</li>
            </ul>
          </div>
          <div className="rounded-lg border border-border p-4">
            <h3 className="mb-2 font-semibold">Needs an AI model</h3>
            <ul className="list-disc space-y-1.5 pl-5 text-sm">
              <li>
                <B>Ask AI for new suggestions</B> on Campaigns, and the monthly campaign suggestions (Campaign strategist).
              </li>
              <li>
                <B>Let AI fill this campaign</B> (new ideas from a campaign&apos;s brief, research and media).
              </li>
              <li>Writing a planned post from its idea (Scriptwriter), and the reviews that score it (Critic, Fact checker, Brand editor).</li>
              <li>
                <B>Recreate with this feedback</B> on a post.
              </li>
              <li>Topping up the evergreen bank twice a week.</li>
              <li>Describing and tagging your uploaded photos and clips, so they can be matched to posts (a picture-reading model).</li>
              <li>Editing your own footage into a post: choosing the best parts and writing the narration.</li>
              <li>Brand Kit profile texts for each channel.</li>
              <li>
                <B>Test every model now</B> and <B>Try this agent</B> in the AI Gateway.
              </li>
            </ul>
            <p className="hint mt-3">
              When no model answers, these wait and are tried again by themselves; posts already planned are then taken from your
              evergreen bank or the ready-made library so the schedule is not left empty.
            </p>
          </div>
        </div>
      </Section>

      <Section id="checking" title="How to check the system yourself">
        <p className="text-sm">
          Open{" "}
          <Link href="/system-check" className="font-medium text-accent">
            System check
          </Link>
          . It looks at the live system every time it opens and groups the result into six stages. Each line is marked Working, Needs
          attention, Not working or Optional, and anything that needs attention says what to do.
        </p>
        <Table
          head={["Button", "What it does", "When to use it"]}
          rows={[
            [<B key="c">Check again</B>, "Re-reads everything: database, timers, worker, models, voice, videos, slides, schedule, publishing.", "Any time. It only reads."],
            [<B key="c">Test an AI model now</B>, "Sends one small question to your models, best first, and reports which one answered and how fast.", "When nothing new is being written."],
            [<B key="c">Run the start-to-end test</B>, "Makes one real video post and one real carousel from the ready-made library, and edits two sample recordings, through the same workers as any post. Nothing is published.", "After any change to keys or accounts. About five minutes."],
            [<B key="c">Check the voice engines</B>, "Has the worker install every voice engine and record a sentence with each. It also says whether copying your own voice is set up.", "After changing a voice. About five minutes."],
          ]}
        />
      </Section>

      <Section id="stuck" title="If something looks stuck">
        <Table
          head={["What you see", "Where to look"]}
          min={560}
          rows={[
            ["A post says “Making voiceover…” for more than 15 minutes", "System check → Background work. Then GitHub → Actions → video-renderer → latest run."],
            ["A post says “Last attempt failed”", "The reason is written on the post. Press Regenerate voiceover or Redraw the images."],
            ["A post says “Waiting for pictures”", "Nothing to do: the day's free picture allowance is used up and the video is built by itself after midnight UTC (5:30 am in India). The post has a button to build it at once without pictures."],
            ["A finished video has plain backgrounds", "The post says how many scenes have no picture. Press Re-render video; if the allowance is still used up, it waits and is built by itself."],
            ["No new posts are being written", "System check → AI models, then press Test an AI model now. In AI Gateway, press Test on each provider."],
            ["Google says “Access blocked” when connecting YouTube", "Your Google account is not on the Google project's list of test users. Google Cloud → Google Auth Platform → Audience → Test users → Add users, then connect again in Channels."],
            ["YouTube says its sign-in has ended, or will end soon", "While your Google project is in “Testing”, Google ends the sign-in every 7 days. Channels → Connect again renews it in a few seconds; you are reminded the day before. Channels also lists what Google asks for to leave Testing."],
            ["A model you switched on is not used by an agent", "AI Gateway → Agent team → the agent's Model routing box lists it under “Tried automatically”. A paid model is skipped while the monthly AI budget is $0: set a budget under Providers and usage."],
            ["Meta asks for “Business verification” and “App Review” while creating the Facebook app", "Not needed: they are for apps other people use. On the Requirements screen press Next; Channels → Facebook and Instagram → “How to set this up” has every step for a personal account."],
            ["Facebook shows “Invalid Scopes” when connecting", "A permission the app asks for has not been added to the Meta app's use cases. Channels → Facebook and Instagram → step 4 lists the four to add."],
            ["LinkedIn says its sign-in has ended, or will end soon", "LinkedIn ends every sign-in 60 days after it is made. Channels → Connect again starts a fresh 60 days; you are reminded the day before."],
            ["You want to know where a post went", "Its page → Channels lists each channel: scheduled, published with the time and “Open the post”, or failed with the reason. The Posts list shows a badge such as “On 3 of 4”."],
            ["A post did not go out at its time", "The post's own page shows the reason. An expired sign-in is fixed in Channels by connecting the account again; then press Reschedule, which sends it only to the channels that do not have it yet."],
            ["You are not sure what happened overnight", "The bell lists everything that finished or failed, newest first."],
          ]}
        />
      </Section>

      <Section id="where" title="Where each part runs">
        <Table
          head={["Service", "What it holds", "Cost"]}
          min={560}
          rows={[
            [<B key="w">Vercel</B>, "The app itself: every page, the writing and review, the publishing calls.", "Free tier"],
            [<B key="w">Supabase</B>, "The database, your files (1 GB), your keys in an encrypted vault, and the 10-minute timer.", "Free tier"],
            [<B key="w">GitHub Actions</B>, "The worker: voice, video, slide images and footage editing. A run takes one to five minutes.", "Free allowance"],
            [<B key="w">Cloudflare Workers AI</B>, "Scene pictures for videos when you have no photo or clip that fits.", "Free daily allowance"],
            [<B key="w">AI providers</B>, "The models you switched on in AI Gateway. Free providers cost nothing; Anthropic (Claude) is paid for by use and stays off unless you switch a model on.", "Free models, unless you choose a paid one"],
          ]}
        />
      </Section>

      <Section id="sources" title="Where voices, pictures, music and words come from">
        <p className="text-sm">Everything the app puts into a post comes from one of these, each free to use as the app uses it.</p>
        <Table
          head={["Part", "Source", "Terms"]}
          rows={[
            ["Voices (English, Hindi)", "Kokoro text-to-speech (hexgrad/Kokoro-82M), run on the worker", "Apache 2.0"],
            ["Hindi and Hinglish voice “Inaya”", "Indus Pocket TTS (Indus Labs), based on Kyutai's Pocket TTS", "CC BY 4.0"],
            ["Your own voice (optional)", "Kyutai Pocket TTS, copying your recording", "Kyutai's terms on Hugging Face; your own voice only"],
            ["Safety-net voice", "Piper voices (rhasspy/piper-voices: “ryan” English, “pratham” Hindi)", "Each voice's model card on Hugging Face"],
            ["Captions from your footage", "faster-whisper with OpenAI's Whisper “base” model", "MIT"],
            ["AI pictures", "Cloudflare Workers AI, FLUX.1 [schnell] by Black Forest Labs", "Apache 2.0; free daily allowance"],
            ["Stock photos", "Pexels and Pixabay (with your free keys), Openverse (StockSnap, public domain), Wikimedia Commons (CC0 collections)", "Pexels and Pixabay licences: free use, no credit required; public domain and CC0: no conditions"],
            ["Music", "Six original instrumental tracks made for this app (scripts/make-music.ts)", "Original; no licence needed"],
            ["Fonts on slides and captions", "Inter and Noto Sans Devanagari", "SIL Open Font License 1.1"],
            ["Logo, covers, icons", "Drawn from your own Brand Kit logo and colours", "Yours"],
            ["Writing, reviews, picture descriptions", "The AI providers you connect in AI Gateway (now NVIDIA NIM and OpenRouter's free models)", "Each provider's terms"],
            ["Research", "Google News feeds (India and Singapore editions) and the feeds you add", "Headlines and links only, with their sources"],
            ["Your photos and clips", "Your Media library", "Yours"],
          ]}
        />
        <p className="hint">
          Stock photographers are listed on each post&apos;s page. Pexels asks apps to link to it when its photos are shown; the post page
          names Pexels with each of its photos.
        </p>
      </Section>

      {parts.length > 0 && <OwnerGuide />}
    </div>
  );
}

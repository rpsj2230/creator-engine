// A ready-to-use library of proven structures, hook formulas and full example
// posts, seeded so the system writes well from day one without the owner
// supplying anything. A small model filling a good structure with good examples
// beats a strong model writing free-form, so these are fed into every brief.
//
// The examples are evergreen and deliberately contain no statistics, prices or
// invented personal experiences — they teach voice and structure only. Every one
// of them is required (by a test) to pass the deterministic quality linter.

export type Category = "ai" | "nri" | "general";
export type Exemplar = {
  key: string;
  // A plain title, used when the post is published as an evergreen stand-in.
  title: string;
  category: Category;
  format: "short_video" | "carousel" | "text" | "image";
  language: "English" | "Hindi";
  hook: string;
  script: string;
  caption: string;
  hashtags: string[];
};

// ------------------------------------------------------------------ hooks
export const HOOK_FORMULAS: { key: string; pattern: string; example: string }[] = [
  { key: "mistake", pattern: "Most people do [thing] wrong. Here is the fix.", example: "Most people set up an AI agent wrong." },
  { key: "stop_start", pattern: "Stop doing [common habit]. Start doing [better habit].", example: "Stop asking AI questions. Start giving it a brief." },
  { key: "numbered", pattern: "[Number] things to do before/when [situation].", example: "Five things to do in your first week abroad." },
  { key: "before_after", pattern: "[Task] used to be a chore. Here is the easier way.", example: "Sorting email used to eat my mornings. Here is the easier way." },
  { key: "why_question", pattern: "Why does [frustrating thing] keep happening?", example: "Why does your AI tool keep giving vague answers?" },
  { key: "myth", pattern: "Everyone says [belief]. It is not that simple.", example: "Everyone says moving abroad is all about the paperwork. It is not." },
  { key: "nobody_tells", pattern: "Nobody tells you this about [topic].", example: "Nobody tells you this about your first festival away from home." },
  { key: "if_then", pattern: "If you are [audience], do this before [event].", example: "If you are moving abroad, do this before you book the flight." },
  { key: "checklist", pattern: "[Situation]? Do these [number] things first.", example: "New job in a new country? Do these four things first." },
  { key: "versus", pattern: "[Option A] or [Option B]: which one fits you?", example: "Chatbot or agent: which one do you actually need?" },
  { key: "cost", pattern: "Ignoring [small thing] is quietly costing you [outcome].", example: "Ignoring this one setting is quietly costing you focus." },
  { key: "explained", pattern: "[Concept], explained in under a minute.", example: "AI agents, explained in under a minute." },
];

// ------------------------------------------------------------------ structures
export const STRUCTURES: Record<string, string[]> = {
  short_video: [
    "Hook: one line under 15 words that names the problem or promise.",
    "Why it matters: one sentence on what the viewer gains or avoids.",
    "Three or four concrete steps or points, one short sentence each.",
    "The common mistake to avoid.",
    "Close with a clear call to action or a question.",
  ],
  carousel: [
    "Slide 1: the hook as a headline.",
    "Slides 2 to 6: one idea per slide, a short sentence or two each.",
    "Last slide: the takeaway and a call to action.",
    "Separate slides with a line containing only ---.",
  ],
  text: [
    "Opening line that states the point plainly.",
    "Short paragraphs, one idea each.",
    "One concrete, relatable example.",
    "What the reader should do next.",
    "Close with a question that invites a reply.",
  ],
  image: [
    "One striking headline line.",
    "Two or three supporting sentences.",
    "An invitation to save or share.",
  ],
};

// ------------------------------------------------------------------ examples
export const EXEMPLARS: Exemplar[] = [
  {
    key: "ai-sv-one-job",
    title: "Give your AI agent one job",
    category: "ai",
    format: "short_video",
    language: "English",
    hook: "Your AI agent fails because you gave it ten jobs.",
    script:
      "Your AI agent fails because you gave it ten jobs. Here is how to fix that today. Step one: pick a single, boring task you repeat every week, like sorting support emails into folders. Step two: write the exact steps you follow, in plain sentences, as if you were training a new colleague. Step three: describe what a good result looks like, and what should make it stop and ask you. Step four: run it on five real examples and read every output yourself. The common mistake is trusting it before you have checked it. An agent is only as clear as its instructions. Start with one narrow job, prove it works, then add the next. Which weekly task would you hand over first? Tell me in the comments.",
    caption: "One narrow job, clear steps, a definition of done. Save this before you build your next agent.",
    hashtags: ["aiagents", "automation", "productivity", "aitools", "techtips"],
  },
  {
    key: "ai-sv-brief",
    title: "Brief your AI instead of asking it",
    category: "ai",
    format: "short_video",
    language: "English",
    hook: "Stop asking AI questions. Start giving it a brief.",
    script:
      "Stop asking AI questions. Start giving it a brief. A weak prompt says: write a post about budgeting. A strong prompt gives four things. First, the role: who it should write as. Second, the audience: who is reading and what they already know. Third, the format: length, tone and structure. Fourth, an example of what good looks like. That is it. The model is no longer guessing what you want, so the first answer is usually close. If the result is still off, do not start again. Tell it exactly what to change and why. Treat it like a capable junior teammate, not a search box. Try this on your very next prompt and compare the two answers. Want my simple brief template? Comment the word brief.",
    caption: "Role, audience, format, example. Four lines that change every answer you get. Save it.",
    hashtags: ["promptengineering", "ai", "chatgpt", "productivity", "aitips"],
  },
  {
    key: "ai-car-weekend",
    title: "Five automations to set up this weekend",
    category: "ai",
    format: "carousel",
    language: "English",
    hook: "Five small automations worth setting up this weekend.",
    script:
      "Five small automations worth setting up this weekend\n---\n1. Email filters. Send receipts, newsletters and alerts to their own folders automatically.\n---\n2. Calendar rules. Block focus time every morning before meetings can claim it.\n---\n3. Form to sheet. Let every enquiry land in one spreadsheet instead of your inbox.\n---\n4. Reminders that repeat. Bills, renewals and follow-ups should never rely on memory.\n---\n5. A weekly review note. One template that asks the same three questions every Friday.\n---\nStart with the one that annoys you most. Save this and tell me which one you will set up first.",
    caption: "Small automations, big calm. Which one are you starting with?",
    hashtags: ["automation", "productivity", "worksmarter", "techtips", "lifehacks"],
  },
  {
    key: "ai-text-agent",
    title: "What an AI agent really is",
    category: "ai",
    format: "text",
    language: "English",
    hook: "An AI agent is not a smarter chatbot. Here is the real difference.",
    script:
      "An AI agent is not a smarter chatbot. Here is the real difference.\n\nA chatbot answers. You ask a question, it replies, and the conversation ends there. An agent acts. You give it a goal, and it works out the steps, uses tools, checks its own progress and keeps going until the job is done or it needs your help.\n\nThink of booking a trip. A chatbot can suggest an itinerary. An agent can compare options, fill in the forms, and come back to you only when a decision is needed.\n\nThat power comes with three things you must set up properly.\n\nFirst, a clear goal. Vague goals produce vague work. Describe the outcome you want and how you will judge it.\n\nSecond, the right tools. An agent can only do what it has access to. Give it the minimum it needs, and nothing more.\n\nThird, limits. Decide in advance what it may do alone and what needs your approval. Sending an email to a client is very different from drafting one.\n\nThe mistake most people make is starting too big. They try to automate an entire workflow on the first day, it breaks, and they give up.\n\nStart with one small, low-risk task instead. Watch how it behaves. Read the outputs. Tighten the instructions. Only then give it more responsibility.\n\nAgents are not magic and they are not dangerous by default. They are a new kind of teammate that needs a clear brief and a sensible manager.\n\nWhat is one task you would trust an agent with today? Share it below.",
    caption: "Chatbots answer. Agents act. The three things to set up before you trust one.",
    hashtags: ["aiagents", "artificialintelligence", "automation", "futureofwork", "techexplained"],
  },
  {
    key: "ai-img-clear",
    title: "A clear prompt beats a clever one",
    category: "ai",
    format: "image",
    language: "English",
    hook: "A clear prompt beats a clever one.",
    script: "A clear prompt beats a clever one. Say who it is for, what you need and what good looks like. Then let the tool do the typing. Save this as a reminder.",
    caption: "Clarity first. Which prompt habit helped you most?",
    hashtags: ["ai", "prompting", "productivity", "techtips"],
  },
  {
    key: "nri-sv-first-week",
    title: "Five things to do in your first week abroad",
    category: "nri",
    format: "short_video",
    language: "English",
    hook: "Moving abroad? Do these five things in your first week.",
    script:
      "Moving abroad? Do these five things in your first week. One: get a local phone number, because almost every sign-up will ask for it. Two: open a local bank account and learn how transfers home actually work before you need one in a hurry. Three: save your address, emergency numbers and nearest clinic in your phone, and share them with family. Four: learn one route by public transport, from home to work, and practise it once before your first day. Five: keep scanned copies of your passport, visa and offer letter in a secure folder you can reach from anywhere. None of this is exciting, but it removes most of the stress of the first month. The mistake is leaving it all for later. Which of these did you wish you had done sooner? Tell me below.",
    caption: "Five boring tasks that make the first month abroad far easier. Save this for someone who is about to move.",
    hashtags: ["nri", "movingabroad", "expatlife", "indiansabroad", "lifeabroad"],
  },
  {
    key: "nri-sv-family",
    title: "Staying close to family from abroad",
    category: "nri",
    format: "short_video",
    language: "English",
    hook: "Living abroad does not have to mean drifting from family.",
    script:
      "Living abroad does not have to mean drifting from family. Here is what actually works. First, fix a time. A short call at the same hour every week beats a long call that never happens. Second, share the small things. A photo of your lunch or your walk to work keeps you part of daily life at home. Third, plan around festivals early. Decide which ones you will travel for and which ones you will celebrate on a video call, so nobody is left guessing. Fourth, let parents help. Ask for a recipe or advice, because feeling useful matters more than gifts. Distance is real, but silence is a choice. Pick one of these and start this week. What keeps you connected to home? Share it in the comments.",
    caption: "Four small habits that keep family close across time zones. Send this to someone who lives far from home.",
    hashtags: ["nri", "nrilife", "familyfirst", "indiansabroad", "expatlife"],
  },
  {
    key: "nri-car-money",
    title: "Money habits for your first year abroad",
    category: "nri",
    format: "carousel",
    language: "English",
    hook: "Six money habits for your first year abroad.",
    script:
      "Six money habits for your first year abroad\n---\n1. Track every expense for the first three months. You cannot plan what you have not measured.\n---\n2. Build an emergency fund before you invest. Being far from home makes surprises more expensive.\n---\n3. Understand your payslip. Know what is deducted and why.\n---\n4. Compare transfer options before sending money home. Fees and rates differ more than you expect.\n---\n5. Keep one account for bills and one for spending. It removes the guesswork.\n---\n6. Review once a month. Fifteen quiet minutes is enough.\n---\nSave this for your first year, and follow for more practical guides on life abroad.",
    caption: "Simple money habits that make the first year abroad calmer. Which one do you already follow?",
    hashtags: ["nri", "personalfinance", "moneytips", "expatlife", "indiansabroad"],
  },
  {
    key: "nri-text-quiet-part",
    title: "The part of moving abroad nobody prepares you for",
    category: "nri",
    format: "text",
    language: "English",
    hook: "The hardest part of moving abroad is not the paperwork.",
    script:
      "The hardest part of moving abroad is not the paperwork.\n\nPaperwork ends. You get the visa, sign the lease and open the bank account. There is a checklist for all of it, and one day the checklist is complete.\n\nWhat nobody gives you a checklist for is the quiet part. The first festival away from home. The evening you realise you have not spoken your mother tongue all day. The moment something good happens and the people you most want to tell are asleep in another time zone.\n\nThis is normal, and it passes faster when you plan for it.\n\nBuild a routine early. Familiar habits make an unfamiliar place feel smaller. A regular walk, a favourite shop, a weekly call home.\n\nFind your people on purpose. Community rarely happens by accident in a new country. Join one group built around something you enjoy, whether that is cricket, cooking or coding, and keep showing up.\n\nBring home with you. Cook the food you grew up with. Celebrate the festivals, even in a small way. Teach a colleague about them.\n\nStay curious about where you are. The goal is not to recreate home. It is to add a second one.\n\nAnd be patient with yourself. Feeling settled is not a single day. It arrives slowly, and then one morning you notice you know the bus routes, the shortcuts and the name of the person who makes your coffee.\n\nMoving abroad stretches you in ways a new job never will. That is the difficult part, and also the best part.\n\nWhat helped you feel at home in a new place? Share it with someone who is just starting out.",
    caption: "Paperwork ends. Feeling at home takes longer. A few things that help.",
    hashtags: ["nri", "lifeabroad", "expatlife", "indiansabroad", "movingabroad"],
  },
  {
    key: "nri-img-two-homes",
    title: "Home is not one place any more",
    category: "nri",
    format: "image",
    language: "English",
    hook: "Home is not one place any more.",
    script: "Home is not one place any more. It is the city you live in and the one you call every Sunday. Share this with someone who lives between two homes.",
    caption: "Two homes, one heart. Where is your second home?",
    hashtags: ["nri", "nrilife", "indiansabroad", "home"],
  },
  {
    key: "ai-sv-brief-hi",
    title: "AI से बेहतर जवाब कैसे पाएँ",
    category: "ai",
    format: "short_video",
    language: "Hindi",
    hook: "AI से सही जवाब चाहिए? सवाल नहीं, पूरी जानकारी दीजिए।",
    script:
      "AI से सही जवाब चाहिए? सवाल नहीं, पूरी जानकारी दीजिए। ज़्यादातर लोग बस एक लाइन लिखते हैं और फिर कहते हैं कि जवाब अच्छा नहीं आया। असल में गलती सवाल में होती है। अगली बार चार बातें ज़रूर लिखिए। पहली, AI को किस भूमिका में जवाब देना है। दूसरी, यह किसके लिए है और उन्हें पहले से क्या पता है। तीसरी, जवाब कितना लंबा और किस अंदाज़ में चाहिए। चौथी, एक छोटा सा उदाहरण कि अच्छा जवाब कैसा दिखता है। बस इतना करने से पहला ही जवाब काफ़ी बेहतर आता है। अगर फिर भी कुछ कमी लगे, तो नए सिरे से शुरू मत कीजिए। साफ़ बताइए कि क्या बदलना है और क्यों। AI को एक समझदार सहकर्मी की तरह समझिए, सर्च बॉक्स की तरह नहीं। आज ही अपने अगले सवाल में यह आज़माइए और फ़र्क़ देखिए। आप AI से सबसे ज़्यादा क्या काम करवाते हैं? कमेंट में बताइए।",
    caption: "भूमिका, पाठक, अंदाज़ और उदाहरण। इन चार बातों से AI का हर जवाब बेहतर होता है। इसे सेव कर लीजिए।",
    hashtags: ["ai", "aitips", "hindi", "technology", "productivity"],
  },
  {
    key: "nri-sv-family-hi",
    title: "विदेश में रहकर परिवार से जुड़े रहना",
    category: "nri",
    format: "short_video",
    language: "Hindi",
    hook: "विदेश में रहकर भी परिवार से जुड़े रहना मुश्किल नहीं है।",
    script:
      "विदेश में रहकर भी परिवार से जुड़े रहना मुश्किल नहीं है। बस कुछ छोटी आदतें चाहिए। पहली, एक समय तय कर लीजिए। हर हफ़्ते उसी समय की छोटी सी कॉल, उस लंबी कॉल से बेहतर है जो कभी हो ही नहीं पाती। दूसरी, छोटी-छोटी बातें साझा कीजिए। आपके खाने की या दफ़्तर के रास्ते की एक तस्वीर भी घरवालों को आपकी रोज़ की ज़िंदगी का हिस्सा बनाए रखती है। तीसरी, त्योहारों की योजना पहले बना लीजिए। तय कर लीजिए कि किस त्योहार पर घर जाना है और किसे वीडियो कॉल पर मनाना है। चौथी, माता-पिता से सलाह लीजिए। कोई रेसिपी पूछिए या राय माँगिए, क्योंकि काम आने का एहसास किसी तोहफ़े से बड़ा होता है। दूरी सच है, पर चुप्पी हमारी अपनी पसंद है। इनमें से एक आदत इसी हफ़्ते शुरू कीजिए। आपको घर से क्या जोड़े रखता है? कमेंट में ज़रूर बताइए।",
    caption: "चार छोटी आदतें जो दूर रहकर भी परिवार को क़रीब रखती हैं। इसे किसी अपने के साथ शेयर कीजिए।",
    hashtags: ["nri", "nrilife", "hindi", "family", "indiansabroad"],
  },
];

// ------------------------------------------------------------------ selection
// Which seeded category a pillar belongs to, from its name.
export function categoryFor(pillarName: string): Category {
  const p = pillarName.toLowerCase();
  if (/\b(ai|a\.i\.|automation|agent|tech|tool|software|code|coding|prompt|gpt|llm|machine learning|digital)\b/.test(p)) return "ai";
  if (/\b(nri|singapore|expat|abroad|overseas|immigra|visa|india|indian|family|home|culture|festival|money|finance|career|life)\b/.test(p)) return "nri";
  return "general";
}

const isHindi = (language: string) => /hindi|[ऀ-ॿ]/i.test(language);

// The best seeded examples for a post: same language first, then the closest
// category and format. Deterministic, so results are stable and testable.
// `pool` is the brand's own set of examples when it has edited them.
export function exemplarsFor(pillarName: string, format: string, language: string, count = 2, pool: Exemplar[] = EXEMPLARS): Exemplar[] {
  const category = categoryFor(pillarName);
  const lang = isHindi(language) ? "Hindi" : "English";
  const score = (e: Exemplar) =>
    (e.language === lang ? 8 : 0) + (e.category === category ? 4 : 0) + (e.format === format ? 2 : 0);
  return [...pool]
    .map((e, i) => ({ e, i, s: score(e) }))
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .slice(0, Math.max(0, count))
    .map((x) => x.e);
}

// An example rendered as a style reference for the writer.
export function exemplarText(e: Exemplar): string {
  return `HOOK: ${e.hook}\n\nSCRIPT:\n${e.script}\n\nCAPTION:\n${e.caption}\n\nHASHTAGS: ${e.hashtags.map((h) => `#${h}`).join(" ")}`;
}

// A stable small hash, to rotate which hook formulas a given topic is shown.
function hash(text: string): number {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) >>> 0;
  return h;
}

// A few hook formulas for a topic — rotated by topic so posts do not all open alike.
export function hookFormulasFor(seed: string, count = 4, pool: { key: string; pattern: string; example: string }[] = HOOK_FORMULAS): { key: string; pattern: string; example: string }[] {
  if (pool.length === 0) return [];
  const start = hash(seed) % pool.length;
  return Array.from({ length: Math.min(count, pool.length) }, (_, i) => pool[(start + i) % pool.length]);
}

// The structure and hook guidance added to every brief. `playbook` carries the
// brand's own hook formulas and structures when it has edited them.
export function scaffoldText(
  format: string,
  seed: string,
  playbook?: { hooks?: { key: string; pattern: string; example: string }[]; structures?: Record<string, string[]> },
): string {
  const own = playbook?.structures?.[format];
  const beats = own && own.length > 0 ? own : (STRUCTURES[format] ?? STRUCTURES.short_video);
  const hooks = hookFormulasFor(seed, 4, playbook?.hooks ?? HOOK_FORMULAS);
  const structure = `Proven structure to follow:\n${beats.map((b, i) => `${i + 1}. ${b}`).join("\n")}`;
  if (hooks.length === 0) return structure;
  return (
    `${structure}\n\n` +
    `Hook formulas that work (adapt one; do not copy the example):\n${hooks.map((h) => `- ${h.pattern}${h.example ? ` (e.g. "${h.example}")` : ""}`).join("\n")}`
  );
}

// Formats arrive as "short_video" from the database but sometimes as
// "short video" in a brief; logic that depends on the format uses this form.
export function normalizeFormat(format: string): string {
  return format.trim().toLowerCase().replace(/[\s-]+/g, "_");
}

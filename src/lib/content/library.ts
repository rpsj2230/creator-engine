import { EXEMPLARS, type Exemplar } from "./templates";
import { MORE } from "./library-more";

// A library of complete, ready-to-publish evergreen posts. When no AI model is
// available, the system can fill a calendar slot from here instead of leaving it
// empty — so quality never drops to "whatever a template could assemble".
//
// Like the examples, these avoid statistics, prices and invented personal
// experiences, and each one must pass the quality linter (enforced by a test).

const EXTRA: Exemplar[] = [
  {
    key: "ai-sv-check-answer",
    title: "How to check an AI answer before you trust it",
    category: "ai",
    format: "short_video",
    language: "English",
    hook: "Never copy an AI answer without doing these three checks.",
    script:
      "Never copy an AI answer without doing these three checks. AI tools write with confidence even when they are wrong, so the checking is your job. Check one: ask it where each key fact comes from, and open the source yourself. If it cannot point to one, treat that fact as unverified. Check two: ask the same question in a different way. If the two answers disagree, you have found the weak spot. Check three: test it on something you already know well. If it gets your own field wrong, be careful with the rest. This takes two minutes and saves you from sharing something false with your name on it. Use AI for the first draft, and keep the final judgment for yourself. Which of these checks do you already do? Tell me in the comments.",
    caption: "Three quick checks before you trust any AI answer. Save this for your next prompt.",
    hashtags: ["ai", "aitips", "factcheck", "productivity", "techtips"],
  },
  {
    key: "ai-sv-keep-for-yourself",
    title: "Three tasks you should not hand to AI yet",
    category: "ai",
    format: "short_video",
    language: "English",
    hook: "AI is useful, but keep these three tasks for yourself.",
    script:
      "AI is useful, but keep these three tasks for yourself. First, final decisions about people. Hiring, feedback and difficult conversations need context and care that a tool does not have. Let it help you prepare, then decide yourself. Second, anything built on private information. If you would not paste it into a public form, do not paste it into a chatbot without checking how your data is handled. Third, facts you cannot verify. If you are unable to check the answer, you are not saving time, you are borrowing risk. Everything else is fair game: first drafts, summaries, outlines, practice questions and tidy formatting. The skill is not using AI for everything. It is knowing where the line sits for your work. Where do you draw that line? Share it in the comments.",
    caption: "Use AI widely, but keep people decisions, private data and unverifiable facts in your own hands. Save this.",
    hashtags: ["ai", "futureofwork", "productivity", "aitips", "worksmarter"],
  },
  {
    key: "ai-sv-learn-tool",
    title: "A weekly routine for learning any new tool",
    category: "ai",
    format: "short_video",
    language: "English",
    hook: "Here is how to learn any new tool in four short sessions.",
    script:
      "Here is how to learn any new tool in four short sessions. Session one: do not read the manual. Pick one real task from your own work and try to finish it. Session two: write down the three places you got stuck, and look up only those. Session three: repeat the same task from start to finish without notes, so the steps move into memory. Session four: teach it to someone else, or record a short walkthrough for your future self. Explaining a tool is the fastest way to find what you still do not understand. Most people fail because they try to learn every feature at once. You only need the handful that solve your actual problem. Depth comes later, through use. Which tool have you been putting off learning? Tell me below and follow for more.",
    caption: "One real task, three sticking points, one walkthrough. A simple way to learn any tool. Save it.",
    hashtags: ["learning", "productivity", "techtips", "upskilling", "tools"],
  },
  {
    key: "ai-sv-automation-rule",
    title: "How to write a clear automation rule",
    category: "ai",
    format: "short_video",
    language: "English",
    hook: "Every good automation starts with one sentence.",
    script:
      "Every good automation starts with one sentence. When this happens, do that. If you cannot say it that simply, the automation is not ready to build. Start with the trigger: the exact event that begins everything, like a new form submission or an email from a specific sender. Next, the action: the single thing that should happen as a result. Then the exception: the case where it should stop and ask a human. Write those three lines down before you open any tool. It forces you to notice missing steps while they are still cheap to fix. Then build the smallest version, run it on real examples, and watch it for a week. Automating a confused process only produces confusion faster. Clear rule first, tool second. What is the first rule you would write? Comment below.",
    caption: "Trigger, action, exception. Write those three lines before you build anything. Save this.",
    hashtags: ["automation", "productivity", "nocode", "worksmarter", "techtips"],
  },
  {
    key: "ai-sv-protect-accounts",
    title: "Protect your accounts in ten minutes",
    category: "ai",
    format: "short_video",
    language: "English",
    hook: "Ten minutes today can save your accounts from a bad day.",
    script:
      "Ten minutes today can save your accounts from a bad day. Step one: turn on two-step verification for your email first, because your email can reset every other password. Step two: start using a password manager, so each account gets its own long password and you only remember one. Step three: review which apps have access to your main accounts and remove anything you no longer use. Step four: check the recovery phone number and backup email on your account, especially if you have moved country and changed your number. That last one is easy to forget when you live abroad. None of this needs technical skill, just a quiet ten minutes. The mistake is waiting until something goes wrong. Do the first step right now, before you scroll on. Which step will you start with? Tell me in the comments.",
    caption: "Two-step verification, a password manager, an app review and a recovery check. Save this and do it today.",
    hashtags: ["cybersecurity", "onlinesafety", "techtips", "privacy", "digitalsafety"],
  },
  {
    key: "ai-sv-messy-notes",
    title: "Turn a messy note into a clear plan with AI",
    category: "ai",
    format: "short_video",
    language: "English",
    hook: "Paste your messiest notes into AI and ask for this.",
    script:
      "Paste your messiest notes into AI and ask for this. First, ask it to group the notes into themes and name each one. You will see the shape of your own thinking in seconds. Second, ask it to list the decisions hiding inside the notes, because most messy notes are really unmade decisions. Third, ask for the next physical action for each theme, written as a verb you could do today. Finally, ask what is missing: the question you have not asked yet. Read the result with a critical eye and correct anything it misunderstood. The plan is still yours. The tool simply removes the sorting work that stops you from starting. This works for meeting notes, project ideas and even a crowded task list. Try it with one note today. What would you sort first? Comment below.",
    caption: "Themes, decisions, next actions, gaps. Four prompts that turn messy notes into a plan. Save it.",
    hashtags: ["ai", "productivity", "notetaking", "planning", "aitips"],
  },
  {
    key: "nri-sv-rental",
    title: "Before you sign a rental agreement abroad",
    category: "nri",
    format: "short_video",
    language: "English",
    hook: "Renting abroad? Check these five things before you sign.",
    script:
      "Renting abroad? Check these five things before you sign. One: the notice period, for you and for the landlord, and what happens if you need to leave early. Two: the deposit terms, including the conditions for getting it back in full. Three: who pays for repairs, and how quickly problems must be reported. Four: what is included, such as furniture, utilities and internet, written down rather than promised. Five: take dated photos of every room on the day you move in, and share them with the landlord or agent. Rules differ from country to country, so read the local guidance or ask someone who has rented there before. A slow hour with the contract can protect months of savings. The mistake is signing in a hurry because the flat looks nice. What did you wish you had checked? Tell me below.",
    caption: "Notice, deposit, repairs, inclusions and photos. Save this before your next house hunt.",
    hashtags: ["nri", "rentingabroad", "expatlife", "movingabroad", "indiansabroad"],
  },
  {
    key: "nri-sv-friends",
    title: "How to make friends in a new city",
    category: "nri",
    format: "short_video",
    language: "English",
    hook: "Making friends as an adult abroad is a skill. Here is how.",
    script:
      "Making friends as an adult abroad is a skill. Here is how. First, choose one activity and go every week. Friendship grows from seeing the same faces again and again, not from one big event. Second, be the person who makes the plan. Suggest the coffee, book the court, start the group chat. Most people are waiting for someone else to go first. Third, say yes to the invitations that feel slightly inconvenient in your first few months. Fourth, look beyond your own community as well. Friends from home understand your past, and local friends help you understand your present. Expect it to take time. A real circle is built in months, not weekends. Loneliness in a new city is common and it is not a sign you chose wrongly. What helped you find your people? Share it in the comments.",
    caption: "Show up weekly, make the plan, say yes more often. Send this to someone who has just moved.",
    hashtags: ["nri", "expatlife", "newcity", "friendship", "indiansabroad"],
  },
  {
    key: "nri-sv-remittance",
    title: "Sending money home: questions to ask first",
    category: "nri",
    format: "short_video",
    language: "English",
    hook: "Sending money home? Ask these four questions first.",
    script:
      "Sending money home? Ask these four questions first. One: what is the total cost, not only the fee? The exchange rate you are given matters as much as the fee you are shown, so compare the final amount that arrives. Two: how long will it take, and can you track it? A cheaper transfer is not helpful if it lands after the bill is due. Three: are there limits or documents required for larger amounts? Find out before the day you need it. Four: is the provider properly licensed where you live? If you cannot confirm that easily, walk away. Compare two or three options every few months, because the best one changes. Small differences add up when you send money regularly. Keep your receipts in one folder for tax time. How do you compare your options? Tell me in the comments.",
    caption: "Total cost, speed, limits and licensing. Four questions before every transfer. Save this.",
    hashtags: ["nri", "remittance", "moneytips", "personalfinance", "indiansabroad"],
  },
  {
    key: "nri-sv-festivals",
    title: "Handling homesickness during festivals",
    category: "nri",
    format: "short_video",
    language: "English",
    hook: "Festivals away from home can feel heavy. Try this.",
    script:
      "Festivals away from home can feel heavy. Try this. First, plan the day in advance instead of letting it arrive quietly. An empty festival is harder than a small one. Second, cook one dish that smells like home, even if it is not perfect. Third, invite someone. A colleague, a neighbour or another person far from their own family will usually say yes. Fourth, call home at a time that works for both sides, and agree on it the day before so nobody is waiting. Fifth, start one new tradition that belongs to your life here. It gives the day something to look forward to, not only something to miss. Feeling homesick does not mean you made the wrong choice. It means home mattered. How do you celebrate when you are far away? Share it in the comments.",
    caption: "Plan it, cook it, share it, call home, and start one new tradition. Send this to someone celebrating far from family.",
    hashtags: ["nri", "festivals", "homesick", "indiansabroad", "nrilife"],
  },
  {
    key: "nri-sv-visit-home",
    title: "Planning a visit home without burning out",
    category: "nri",
    format: "short_video",
    language: "English",
    hook: "Your trip home should not leave you more tired than work.",
    script:
      "Your trip home should not leave you more tired than work. Here is a better plan. First, decide your priorities before you book. Write down the people you most want real time with, and protect those days. Second, do not fill every evening. Leave gaps, because the best conversations happen when nobody is watching the clock. Third, group visits by area so you are not crossing the city twice a day. Fourth, keep the first and last day free. One to recover from the journey, one to pack without panic. Fifth, tell relatives your plan early, so expectations are set kindly and nobody feels skipped. You cannot see everyone, and trying to will cost you the people who matter most. A calmer trip is a better trip. How do you plan your visits home? Tell me below.",
    caption: "Priorities first, gaps in the plan, and two free days. Save this before you book your next trip home.",
    hashtags: ["nri", "traveltips", "familytime", "indiansabroad", "nrilife"],
  },
  {
    key: "nri-sv-first-job",
    title: "Your first job abroad: habits that help",
    category: "nri",
    format: "short_video",
    language: "English",
    hook: "Starting your first job abroad? These habits help from day one.",
    script:
      "Starting your first job abroad? These habits help from day one. First, ask more questions than feels comfortable. In a new workplace, asking early is seen as care, not weakness. Second, write things down. Names, processes and unwritten rules arrive quickly in the first weeks, and your notes become your guide. Third, watch how people communicate. Notice how direct feedback is, how meetings begin and how decisions are really made, then adapt without losing yourself. Fourth, confirm in writing. A short summary after a discussion prevents most misunderstandings across accents and cultures. Fifth, find one person you can ask the small questions. Every office has someone who enjoys helping. Different is not wrong, it is just new, and new becomes normal faster than you expect. What surprised you most in your first job abroad? Share it in the comments.",
    caption: "Ask early, write it down, observe, confirm, and find your go-to person. Save this for your first week.",
    hashtags: ["nri", "careerabroad", "workculture", "indiansabroad", "careertips"],
  },
];

export const LIBRARY: Exemplar[] = [...EXEMPLARS, ...EXTRA, ...MORE];

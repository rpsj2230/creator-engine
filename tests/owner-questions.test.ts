import { describe, expect, it } from "vitest";
import { answersFromForm, answersNote, draftGaps, knowledgeTitle, needsOwnerDetails, ownerInputNeeded, ownerPlaceholders, parseAiQuestions, parseOwnerQuestions, parseSuggestedAnswers, parseSuggestionReply, withKnownAnswers, needsSuggestions, promisesOwnStory, parseCommonGroups, liveGroups, questionSetKey, cleanSuggestion, missingFacts, factTitle, matchSavedAnswer, isLookupQuestion, isTimeSensitive, parsePersonalQuestionsMode, personalDetailsRule, questionsFromDraft, questionsFromTopic, suggestionPrompt } from "@/lib/content/owner-questions-core";

// A real failed draft: the writer would not invent the owner's life.
const DRAFT = `In [city you moved from], I never did this. In Singapore, I do it daily.
[Owner: please confirm these before recording. Bracketed text is never voiced. 1) The city you moved from. 2) Your commute: the transport mode plus one real step. 3) One weekday food habit and what changed from India. 4) One errand habit. Leave out bills, money and transfers. 5) Any surprise from your first weeks. No address, area, employer or prices, unless a price is your own range.]

In [city you moved from], I never did this. In Singapore, I do it daily: [commute habit].`;

describe("questions for the owner", () => {
  it("come from the writer's numbered note, with what to leave out kept apart", () => {
    const { questions, note } = questionsFromDraft(DRAFT);
    expect(questions).toEqual([
      "The city you moved from",
      "Your commute: the transport mode plus one real step",
      "One weekday food habit and what changed from India",
      "One errand habit. Leave out bills, money and transfers",
    ]);
    expect(note).toBe("No address, area, employer or prices, unless a price is your own range");
  });

  it("come from the blanks when there is no note", () => {
    expect(questionsFromDraft("My rent is [your rent range] and I learned [the lesson you learned]. See [https://example.com].").questions).toEqual([
      "Your rent range (in: “My rent is ___ and I learned ___”)",
      "The lesson you learned (in: “My rent is ___ and I learned ___”)",
    ]);
    expect(draftGaps("Nothing missing here.").blanks).toEqual([]);
  });

  it("are asked only when the post failed for want of the owner's details", () => {
    expect(needsOwnerDetails(DRAFT, [])).toBe(true);
    expect(needsOwnerDetails("A finished script.", ["The topic promises a personal lesson, but there is no confirmed personal lesson."])).toBe(true);
    expect(needsOwnerDetails("A finished script.", ["The hook is weak.", "Cite a source for the statistic."])).toBe(false);
  });

  it("fall back to plain questions about the topic", () => {
    const qs = questionsFromTopic("Finding a place to rent: what I learned the hard way.");
    expect(qs).toHaveLength(3);
    expect(qs[0]).toContain("Finding a place to rent: what I learned the hard way");
  });

  it("read a model's reply and a stored record safely", () => {
    expect(parseAiQuestions('Sure: {"questions": ["What was your first rental like?", "x"]}')).toEqual(["What was your first rental like?"]);
    expect(parseAiQuestions("no json")).toEqual([]);
    expect(parseOwnerQuestions({ questions: ["A?", ""], note: "", answered: true, source: "ai" })).toEqual({ questions: ["A?"], note: "", answered: true, source: "ai" });
    expect(parseOwnerQuestions({ questions: [] })).toBeNull();
  });
});

describe("answers", () => {
  it("are filed under a short title, and handed to the writer with what was left unanswered", () => {
    expect(knowledgeTitle("Your commute: the transport mode plus one real step.")).toBe("Your commute: the transport mode plus one real step");
    expect(knowledgeTitle("x ".repeat(100)).length).toBeLessThanOrEqual(120);
    const note = answersNote([{ question: "The city you moved from", answer: "Pune" }], ["Any surprise from your first weeks"]);
    expect(note).toContain("Q: The city you moved from\nA: Pune");
    expect(note).toContain("leave these parts out rather than invent anything");
    expect(note.length).toBeLessThanOrEqual(2000);
  });
});

describe("blanks written in other styles", () => {
  const LUNCH = `[DRAFT: the owner must fill every bracket with confirmed details before recording.]
[ON SCREEN: the owner's own B-roll of a real weekday lunch.]
In India, my weekday lunch was usually [OWNER TO CONFIRM: for example a home-packed tiffin or the office canteen].
The biggest surprise was [OWNER TO CONFIRM].
I spend about [OWNER RANGE: S$X to S$Y, as of month and year] on a workday lunch.`;

  it("show the draft's own sentence with a gap and its hint, and skip notes for the editor", () => {
    expect(questionsFromDraft(LUNCH).questions).toEqual([
      "In India, my weekday lunch was usually ___ (for example a home-packed tiffin or the office canteen)",
      "The biggest surprise was ___.",
      "I spend about ___ on a workday lunch (S$X to S$Y, as of month and year)",
    ]);
  });

  it("count a topic about the owner's own life as personal", () => {
    expect(needsOwnerDetails("A finished script.", [], "Easier, harder, different: daily life in Singapore vs what I expected")).toBe(true);
    expect(needsOwnerDetails("A finished script.", [], "Here is how a small business could copy this agent chain")).toBe(false);
  });
});

describe("when to stop and ask the owner", () => {
  it("finds blanks left for the owner, not notes for the editor", () => {
    expect(ownerPlaceholders("I used [TOOL NAME] and it got [OBSERVED RESULT].")).toEqual(["TOOL NAME", "OBSERVED RESULT"]);
    expect(ownerPlaceholders("My rent was [OWNER TO CONFIRM: monthly rent].")).toEqual(["OWNER TO CONFIRM: monthly rent"]);
    expect(ownerPlaceholders("I moved in ___.")).toEqual(["___"]);
    expect(ownerPlaceholders("[ON SCREEN: the chart] RAG looks things up first. [PAUSE] [SLIDE 2] [CTA] [B-ROLL]")).toEqual([]);
    expect(ownerPlaceholders("Read the guide [https://example.com] and the [official source].")).toEqual([]);
  });
  it("stops rewriting when only the owner's test or story can fix the post", () => {
    expect(ownerInputNeeded("Photo to text: a free AI test", ["Script is a template with placeholders ([TOOL NAME]) — not publishable until the actual test is recorded."], [])).toBe(true);
    expect(ownerInputNeeded("Product photo cleanup", ["The draft gives a checklist with no test result, no observed output and no verdict."], [])).toBe(true);
    expect(ownerInputNeeded("My first weeks at work in Singapore", ["Hook is weak"], ["fabricated_experience"])).toBe(true);
    // A general topic: the rewrite simply drops the invented experience.
    expect(ownerInputNeeded("What is an AI agent?", ["Hook is weak"], ["fabricated_experience"])).toBe(false);
    expect(ownerInputNeeded("What is an AI agent?", ["Hook is weak", "Script runs long"], [])).toBe(false);
  });
});

describe("suggested answers", () => {
  const asked = { questions: ["How do you get to work?", "What do you eat on a workday?", "Your exact salary?"], note: "no employer names" };
  it("asks for one answer per question, in the owner's voice, within safe limits", () => {
    const prompt = suggestionPrompt({ title: "Getting around Singapore", hook: "My commute", script: "..." }, asked);
    expect(prompt).toContain("1. How do you get to work?");
    expect(prompt).toContain("exactly 3 answers");
    expect(prompt).toContain("verified personal knowledge");
    expect(prompt).toContain("Never name an employer");
    expect(prompt).toContain("Leave out: no employer names");
  });
  it("reads one suggestion per question, filling gaps with empty strings", () => {
    expect(parseSuggestedAnswers('Sure: {"answers": ["I take the MRT, about 35 minutes.", "Usually a hawker centre lunch."]} done', 3)).toEqual(["I take the MRT, about 35 minutes.", "Usually a hawker centre lunch.", ""]);
    expect(parseSuggestedAnswers('{"answers": ["", ""]}', 2)).toBeNull();
    expect(parseSuggestedAnswers("no json here", 2)).toBeNull();
  });
  it("keeps suggestions with the questions, aligned and trimmed", () => {
    const parsed = parseOwnerQuestions({ ...asked, answered: false, source: "ai", suggestions: ["  MRT   daily ", 5] });
    expect(parsed?.suggestions).toEqual(["MRT daily", "", ""]);
    expect(parseOwnerQuestions({ ...asked, answered: false, source: "ai" })?.suggestions).toBeUndefined();
  });
  it("reads confirmed answers for one post and marks those left as suggested", () => {
    const form = new Map<string, string>([
      ["a_p1_0", "MRT daily"],
      ["a_p1_1", "Hawker centre, sometimes the office pantry"],
      ["a_p1_2", ""],
      ["a_p2_0", "not this post"],
    ]);
    const result = answersFromForm(form, "p1", { questions: asked.questions, suggestions: ["MRT daily", "Hawker centre", "S$x"] });
    expect(result.pairs).toEqual([
      { question: "How do you get to work?", answer: "MRT daily", suggested: true },
      { question: "What do you eat on a workday?", answer: "Hawker centre, sometimes the office pantry", suggested: false },
    ]);
    expect(result.unanswered).toEqual(["Your exact salary?"]);
    // The post page's own field names.
    expect(answersFromForm(new Map([["answer_0", "Bus"]]), "p1", { questions: ["How do you get to work?"] }, true).pairs).toEqual([{ question: "How do you get to work?", answer: "Bus", suggested: false }]);
  });
});

describe("when to draft suggestions again", () => {
  const q = { questions: ["City you moved from?", "Your commute?"], note: "", answered: false, source: "ai" as const };
  it("drafts for a post with none, and never for an answered one", () => {
    expect(needsSuggestions(q, null)).toBe(true);
    expect(needsSuggestions({ ...q, answered: true }, null)).toBe(false);
  });
  it("tries the empty ones again only once Personal knowledge has grown", () => {
    const some = { ...q, suggestions: ["", "MRT"], suggestedAt: "2026-11-25T03:00:00Z" };
    expect(needsSuggestions(some, "2026-11-25T02:00:00Z")).toBe(false);
    expect(needsSuggestions(some, "2026-11-25T04:00:00Z")).toBe(true);
    expect(needsSuggestions(some, null, true)).toBe(true);
    expect(needsSuggestions({ ...some, suggestedAt: undefined }, null)).toBe(true);
    // Fully suggested, but Personal knowledge grew since: checked again, as
    // an answer given on another post may answer this one.
    expect(needsSuggestions({ ...some, suggestions: ["Pune", "MRT"] }, "2026-11-25T04:00:00Z")).toBe(true);
    expect(needsSuggestions({ ...some, suggestions: ["Pune", "MRT"] }, "2026-11-25T02:00:00Z")).toBe(false);
  });
});

describe("how often the owner is asked", () => {
  it("is general by default: asking only when the owner switches it on", () => {
    expect(parsePersonalQuestionsMode(null)).toBe("never");
    expect(parsePersonalQuestionsMode({ mode: "never" })).toBe("never");
    expect(parsePersonalQuestionsMode({ mode: "always" })).toBe("never");
    expect(parsePersonalQuestionsMode({ mode: "essential" })).toBe("essential");
  });
  it("lets blanks through only for posts that promise the owner's own story, unless switched off", () => {
    expect(personalDetailsRule("essential")).toContain("at most 4");
    expect(personalDetailsRule("essential")).toContain("every other post is general");
    expect(personalDetailsRule("never")).not.toContain("square brackets");
    expect(personalDetailsRule("never")).toContain("every post");
  });
});

describe("facts that go out of date", () => {
  it("does not ask the owner to look things up", () => {
    expect(isLookupQuestion("Could you check the MOM work pass page and tell me the date you checked it, so I can quote that date in the video?")).toBe(true);
    expect(isLookupQuestion("Please confirm the fee on the official site")).toBe(true);
    expect(isLookupQuestion("Roughly which year did you move to Singapore?")).toBe(false);
    const parsed = parseOwnerQuestions({ questions: ["Your commute?", "Check the MOM page and give the date you checked it", "Year you moved?"], suggestions: ["MRT", "April 2026", ""], note: "", answered: false, source: "ai" });
    expect(parsed?.questions).toEqual(["Your commute?", "Year you moved?"]);
    expect(parsed?.suggestions).toEqual(["MRT", ""]);
  });
  it("marks prices, rules and 'now' facts as changing, but not past events", () => {
    expect(isTimeSensitive("A typical weekday lunch costs me", "about S$5 to S$8")).toBe(true);
    expect(isTimeSensitive("Work pass rules", "the minimum qualifying salary rule")).toBe(true);
    expect(isTimeSensitive("What I use for notes", "Currently I use a free app")).toBe(true);
    expect(isTimeSensitive("Year you moved", "I moved in 2019")).toBe(false);
    expect(isTimeSensitive("Your commute", "I take the MRT and walk the last stretch")).toBe(false);
  });
});

describe("questions Personal knowledge already answers", () => {
  const asked = { questions: ["Year you moved?", "Your commute?", "City you came from?"], note: "", answered: false, source: "ai" as const, suggestions: ["", "MRT", ""] };
  it("reads which questions are already known", () => {
    expect(parseSuggestionReply('{"answers": ["2019", "MRT and a short walk", "Pune"], "known": [1, 3, 9]}', 3)).toEqual({ answers: ["2019", "MRT and a short walk", "Pune"], known: [0, 2] });
    expect(parseSuggestionReply('{"answers": ["2019", "MRT", ""], "known": [3]}', 3)?.known).toEqual([]);
  });
  it("takes known questions off the owner's list and keeps their answers for the rewrite", () => {
    const next = withKnownAnswers(asked, ["2019", "MRT and a short walk", "Pune"], [0, 2]);
    expect(next.questions).toEqual(["Your commute?"]);
    expect(next.suggestions).toEqual(["MRT"]);
    expect(next.known).toEqual([{ question: "Year you moved?", answer: "2019" }, { question: "City you came from?", answer: "Pune" }]);
    expect(next.answered).toBe(false);
  });
  it("needs nothing from the owner when every question is known", () => {
    const next = withKnownAnswers(asked, ["2019", "MRT", "Pune"], [0, 1, 2]);
    expect(next.questions).toEqual([]);
    expect(next.answered).toBe(true);
    // Stored and read back, known answers survive.
    expect(parseOwnerQuestions({ ...asked, known: next.known })?.known).toHaveLength(3);
  });
});

describe("which posts may ask the owner at all", () => {
  it("only posts that promise the owner's own story or test", () => {
    expect(promisesOwnStory("My first weeks at work in Singapore")).toBe(true);
    // A campaign's description no longer makes every post in it personal.
    expect(promisesOwnStory("Photo of a printed notice to editable text", [null, "One everyday task, honestly tested"])).toBe(false);
    expect(promisesOwnStory("What not to paste into a free AI tool", [null, "my own tests of free tools, lived experience"])).toBe(false);
    expect(promisesOwnStory("Photo to text", ["I tested three free apps on a printed notice"])).toBe(true);
    expect(promisesOwnStory("What I miss most about home at year-end")).toBe(true);
    expect(promisesOwnStory("What is a vector database and why do AI agents need one?", ["AI agents crash course", "Explain each idea plainly"])).toBe(false);
    expect(promisesOwnStory("RAG explained: the open-book exam for AI")).toBe(false);
    expect(promisesOwnStory("Work pass basics in plain words", ["Singapore job hunting guide for Indian professionals"])).toBe(false);
  });
});

describe("answer once", () => {
  const list = [
    { postId: "p1", postTitle: "My first weeks", question: "Roughly which year did you move to Singapore?", suggestion: "" },
    { postId: "p2", postTitle: "Job hunting", question: "When did you move (the year is enough)?", suggestion: "2019" },
    { postId: "p2", postTitle: "Job hunting", question: "How long did your search take?", suggestion: "" },
    { postId: "p3", postTitle: "Commute", question: "How do you get to work?", suggestion: "MRT" },
  ];
  it("groups the same fact asked by different posts, and nothing else", () => {
    const groups = parseCommonGroups('{"groups": [{"question": "Which year did you move to Singapore?", "items": [1, 2]}, {"question": "Commute", "items": [4]}, {"question": "Dup", "items": [1, 3]}]}', list);
    expect(groups).toEqual([{ question: "Which year did you move to Singapore?", suggestion: "2019", items: [{ postId: "p1", question: list[0].question }, { postId: "p2", question: list[1].question }] }]);
  });
  it("never groups a question about one post's own test", () => {
    const tests = [
      { postId: "t1", postTitle: "Notes to slides: a free AI test", question: "Which free AI tool did you use for the test?", suggestion: "" },
      { postId: "t2", postTitle: "Photo to text: a free AI test", question: "Which tool did you try?", suggestion: "" },
    ];
    expect(parseCommonGroups('{"groups": [{"question": "Which free AI tool did you use for the test?", "items": [1, 2]}]}', tests)).toEqual([]);
  });
  it("keeps a group only while its questions still wait in two posts", () => {
    const groups = parseCommonGroups('{"groups": [{"question": "Year moved?", "items": [1, 2]}]}', list);
    expect(liveGroups(groups, list)).toHaveLength(1);
    expect(liveGroups(groups, list.filter((q) => q.postId !== "p1"))).toHaveLength(0);
  });
  it("notices when the waiting questions change", () => {
    expect(questionSetKey(list)).toBe(questionSetKey([...list].reverse()));
    expect(questionSetKey(list)).not.toBe(questionSetKey(list.slice(1)));
  });
});

describe("suggested answers hold only the owner's own words", () => {
  it("drops notes addressed to the owner", () => {
    expect(cleanSuggestion("My red flag is a rushed deposit. Please confirm or replace with your own example.")).toBe("My red flag is a rushed deposit.");
    expect(cleanSuggestion("I take the MRT. Replace with your own if different. It takes about 35 minutes.")).toBe("I take the MRT. It takes about 35 minutes.");
    expect(cleanSuggestion("I usually video call on Sundays [please confirm the day].")).toBe("I usually video call on Sundays.");
    expect(cleanSuggestion("I checked the agreement before paying.")).toBe("I checked the agreement before paying.");
  });
});

describe("answers stay with their own question", () => {
  it("matches by the question's words when a question was removed meanwhile", () => {
    // Shown: three questions. Since then the first was answered from Personal knowledge.
    const form = new Map<string, string>([
      ["aq_p1_0", "Year you moved?"],
      ["a_p1_0", "2019"],
      ["aq_p1_1", "Your commute?"],
      ["a_p1_1", "MRT"],
      ["aq_p1_2", "City you came from?"],
      ["a_p1_2", "Pune"],
    ]);
    const now = { questions: ["Your commute?", "City you came from?"] };
    expect(answersFromForm(form, "p1", now).pairs).toEqual([
      { question: "Your commute?", answer: "MRT", suggested: false },
      { question: "City you came from?", answer: "Pune", suggested: false },
    ]);
  });
});

describe("facts your posts are missing", () => {
  const open = [
    { postId: "p1", postTitle: "My first weeks", question: "Which year did you move?", suggestion: "" },
    { postId: "p2", postTitle: "Job hunting", question: "When did you arrive (year)?", suggestion: "2019" },
    { postId: "p2", postTitle: "Job hunting", question: "How long did your search take?", suggestion: "About four months. Please confirm or replace with your own example." },
    { postId: "p3", postTitle: "Notes to slides: a free AI test", question: "Which free AI tool did you use for the test?", suggestion: "" },
  ];
  const groups = [{ question: "Which year did you move to Singapore?", suggestion: "2019", items: [{ postId: "p1", question: open[0].question }, { postId: "p2", question: open[1].question }] }];
  it("lists each fact once: shared ones first, then each post's own", () => {
    const facts = missingFacts(open, groups);
    expect(facts.map((f) => [f.question, f.posts, f.shared])).toEqual([
      ["Which year did you move to Singapore?", ["My first weeks", "Job hunting"], true],
      ["How long did your search take?", ["Job hunting"], false],
      ["Which free AI tool did you use for the test?", ["Notes to slides: a free AI test"], false],
    ]);
    expect(facts[1].suggestion).toBe("About four months.");
  });
  it("names a post's own test fact after the post, so tests never overwrite each other", () => {
    expect(factTitle("Which free AI tool did you use for the test?", ["Notes to slides: a free AI test"])).toMatch(/^Notes to slides: a free AI test: /);
    expect(factTitle("Which year did you move to Singapore?", ["A", "B"])).not.toMatch(/^A: /);
  });
});

describe("a post asks at most once", () => {
  it("keeps a closed record even with no questions left, so the post is known to have asked", () => {
    expect(parseOwnerQuestions({ questions: [], answered: true, source: "ai", note: "" })).toMatchObject({ questions: [], answered: true });
    expect(parseOwnerQuestions({ questions: [], answered: false, source: "ai", note: "" })).toBeNull();
  });
});

describe("a question already answered in other words", () => {
  const saved = [
    { title: "Roughly which year did you move to Singapore?", body: "2019" },
    { title: "How do you usually get to work?", body: "MRT and a short walk" },
    { title: "What do you miss most about home at year-end?", body: "The family dinner" },
  ];
  it("is matched to the saved answer when it asks the same thing", () => {
    expect(matchSavedAnswer("Which year did you move to Singapore?", saved)?.body).toBe("2019");
    expect(matchSavedAnswer("When did you move to Singapore (year)?", saved)?.body).toBe("2019");
    expect(matchSavedAnswer("How do you get to work usually?", saved)?.body).toBe("MRT and a short walk");
  });
  it("is not matched when it asks something else", () => {
    expect(matchSavedAnswer("How long did your job search take?", saved)).toBeNull();
    expect(matchSavedAnswer("What surprised you at work in your first week?", saved)).toBeNull();
    expect(matchSavedAnswer("Why?", saved)).toBeNull();
  });
});

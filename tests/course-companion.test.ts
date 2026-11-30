import { describe, expect, it } from "vitest";
import { codeCells, companionKey, companionPrompt, linesInCode, notebookFile, parseCompanion, parseCompanionRecord } from "@/lib/content/course-companion-core";
import { SERIES } from "@/lib/content/series";
import { boardEvents, codeText, CODE_FONT } from "@/lib/media/boards";
import { parseBoard, parseVisualPlan, placeScenes, visualPrompt } from "@/lib/media/visual-plan";
import { publicBaseUrl } from "@/lib/public-url";
import { isPublicPath } from "@/lib/public-paths";

const course = SERIES.find((s) => s.key === "ai-decoded")!;
const rag = course.course![12];
const nets = course.course![3];

const CODE = [
  "!pip install -q chromadb sentence-transformers",
  "# %%",
  "import chromadb",
  "from google.colab import userdata",
  "",
  "# Keep the notes in a collection",
  "client = chromadb.Client()",
  'notes = client.create_collection("notes")',
  "for i, text in enumerate(my_notes):",
  "    notes.add(ids=[str(i)], documents=[text])",
  "# %%",
  'found = notes.query(query_texts=["visa rules"], n_results=3)',
  "print(found)",
].join("\n");

const answer = (code: string) =>
  JSON.stringify({
    steps: ["Open a new Google Colab notebook.", "Paste the code into the first cell.", "Press the play button and read the three notes it finds."],
    code,
    needs: ["chromadb", "sentence-transformers"],
    questions: [
      { q: "What does a chunk mean?", a: "A small piece of a document stored on its own." },
      { q: "Why show the source?", a: "So the viewer can check where the answer came from." },
      { q: "What if nothing relevant is found?", a: "The assistant should say it does not know." },
    ],
  });

describe("the build-along companion of a course episode", () => {
  it("is written from the script, continues the previous code and keeps the course's tools", () => {
    const prompt = companionPrompt({ series: course.fullName!, episode: 13, title: "Vector Databases Explained | AI Decoded #13", lesson: rag, level: { number: 4, total: 7, name: "Memory and senses" }, stack: course.stack, project: course.project, script: "Today we store your notes in Chroma.", previousCode: "print('episode 9')" });
    expect(prompt).toContain("episode 13");
    expect(prompt).toContain("Vector database, Vector index (HNSW)");
    expect(prompt).toContain("building AI agents on their own");
    expect(prompt).toContain("Store your notes in Chroma");
    expect(prompt).toContain("print('episode 9')");
    expect(prompt).toContain("google.colab.userdata");
    expect(prompt).toContain('"# %%"');
    expect(prompt).toContain("Today we store your notes in Chroma.");
    const noCode = companionPrompt({ series: course.fullName!, episode: 3, title: "AI Decoded #3", lesson: nets, level: null, script: "Neural networks.", previousCode: "x = 1" });
    expect(noCode).toContain('- code: "" (this episode has no code).');
    expect(noCode).not.toContain("x = 1");
  });

  it("accepts a usable answer and refuses broken ones", () => {
    const key = companionKey("a script");
    const ok = parseCompanion(`Here it is:\n${answer(CODE)}`, key, true)!;
    expect(ok.key).toBe(key);
    expect(ok.steps).toHaveLength(3);
    expect(ok.code).toContain("chromadb.Client()");
    expect(ok.needs).toEqual(["chromadb", "sentence-transformers"]);
    expect(ok.questions).toHaveLength(3);
    // Code in a fence is unwrapped.
    expect(parseCompanion(answer("```python\n" + CODE + "\n```"), key, true)!.code.startsWith("!pip")).toBe(true);
    // A build episode needs code; a key typed into it is refused.
    expect(parseCompanion(answer(""), key, true)).toBeNull();
    expect(parseCompanion(answer(`${CODE}\napi_key = "sk-abcdefghijklmnopqrstuvwx"`), key, true)).toBeNull();
    expect(parseCompanion("not json", key, true)).toBeNull();
    // A "try" episode keeps no code.
    expect(parseCompanion(answer(CODE), key, false)!.code).toBe("");
    // The stored record reads back the same.
    expect(parseCompanionRecord({ ...ok, model: "m" })).toEqual(ok);
    expect(parseCompanionRecord({ steps: [] })).toBeNull();
  });

  it("changes key when the script changes", () => {
    expect(companionKey("one  script")).toBe(companionKey("one script"));
    expect(companionKey("one script")).not.toBe(companionKey("another script"));
  });

  it("makes a notebook for Google Colab, cell by cell", () => {
    expect(codeCells(CODE)).toHaveLength(3);
    const nb = JSON.parse(notebookFile({ title: "AI Decoded #10", outcome: "build RAG", steps: ["Open Colab", "Run it"], code: CODE, link: "https://youtu.be/x" }));
    expect(nb.nbformat).toBe(4);
    expect(nb.cells).toHaveLength(4);
    expect(nb.cells[0].cell_type).toBe("markdown");
    expect(nb.cells[0].source.join("")).toContain("**By the end you can** build RAG.");
    expect(nb.cells[0].source.join("")).toContain("https://youtu.be/x");
    expect(nb.cells[2].source.join("")).toContain("    notes.add(ids=[str(i)], documents=[text])");
  });
});

describe("code on screen", () => {
  it("shows only lines that are in the episode's code", () => {
    expect(linesInCode(["client = chromadb.Client()", "for i, text in enumerate(my_notes):"], CODE)).toBe(true);
    expect(linesInCode(["client = chromadb.Client(  )"], CODE)).toBe(false);
    expect(linesInCode(["client = chromadb.Client()"], "")).toBe(false);
    const narrations = ["Welcome back.", "First we keep the notes in a collection.", "Then we ask it for the closest three."];
    const reply = JSON.stringify({
      scenes: [
        { kind: "footage", query: "person laptop desk" },
        { kind: "board", board: { type: "code", title: "Keep the notes", lines: ["client = chromadb.Client()", 'notes = client.create_collection("notes")'] } },
        { kind: "board", board: { type: "code", lines: ["results = made_up_call(3)"] } },
      ],
    });
    const plan = parseVisualPlan(reply, narrations, () => "desk", { code: CODE });
    expect(plan[1]).toEqual({ kind: "board", board: { type: "code", title: "Keep the notes", lines: ["client = chromadb.Client()", 'notes = client.create_collection("notes")'] } });
    // A line not in the code: footage instead.
    expect(plan[2].kind).toBe("footage");
    // Without the code no code board is accepted.
    expect(parseVisualPlan(reply, narrations, () => "desk")[1].kind).toBe("footage");
    // Other writers' scene plans never place code boards.
    const placed = placeScenes([{ kind: "footage", query: "a" }, { kind: "footage", query: "b" }], ["Hello there friends", "First we keep the notes"], [{ at: "First we keep the notes", board: { type: "code", lines: ["x = 1"] } }]);
    expect(placed[1].kind).toBe("footage");
  });

  it("keeps the indentation and offers the code board only with code", () => {
    expect(parseBoard({ type: "code", lines: ["for x in y:", "\tprint(x)  "] })).toEqual({ type: "code", lines: ["for x in y:", "    print(x)"] });
    expect(parseBoard({ type: "code", lines: [] })).toBeNull();
    const base = { title: "t", pillar: "AI", technical: true, scenes: ["a", "b"] };
    expect(visualPrompt(base)).not.toContain('"type":"code"');
    const withCode = visualPrompt({ ...base, code: CODE });
    expect(withCode).toContain('"type":"code"');
    expect(withCode).toContain("chromadb.Client()");
  });

  it("draws an editor window with the lines in a monospace font", () => {
    const board = { type: "code" as const, title: "Keep the notes", lines: ["for i, text in enumerate(my_notes):", '    notes.add(ids=[str(i)], documents={"a": 1})'] };
    const events = boardEvents(board, { start: 10, end: 20, frame: { width: 1920, height: 1080 }, theme: { accent: "#3b82f6", text: "#FFFFFF", font: "Inter" } });
    const text = events.join("\n");
    expect(text).toContain(`\\fn${CODE_FONT}`);
    expect(text).toContain("KEEP THE NOTES");
    expect(events.filter((e) => e.includes(CODE_FONT))).toHaveLength(2);
    // Braces are escaped and indentation kept.
    expect(text).toContain("\\{");
    expect(text).toContain("\\h\\h\\h\\h");
  });

  it("colours keywords, strings and comments, and never lets code act as a command", () => {
    const c = { accent: "&HFF0000&", text: "&HFFFFFF&" };
    const line = codeText('if ok: print("hi")  # done', c);
    expect(line).toContain("{\\c&HFF0000&}if{\\c&HFFFFFF&}");
    expect(line).toContain('{\\c&HA1E3A6&}"hi"');
    expect(line).toContain("{\\c&H9C847F&}# done");
    expect(codeText('print("a\\nb")', c)).not.toContain("\\n");
    expect(codeText("d = {}", c)).toContain("\\{\\}");
  });
});

describe("the public build-along pages", () => {
  it("are open without signing in", () => {
    expect(isPublicPath("/learn/ai-decoded")).toBe(true);
    expect(isPublicPath("/learn/ai-decoded/8/notebook")).toBe(true);
    expect(isPublicPath("/learning-admin")).toBe(false);
  });

  it("are linked with the app's public address", () => {
    expect(publicBaseUrl({ NEXT_PUBLIC_APP_URL: "https://social.example.org/" })).toBe("https://social.example.org");
    expect(publicBaseUrl({ VERCEL_PROJECT_PRODUCTION_URL: "social.example.org" })).toBe("https://social.example.org");
    expect(publicBaseUrl({ APP_URL: "http://insecure.example.org", VERCEL_PROJECT_PRODUCTION_URL: "social.example.org" })).toBe("https://social.example.org");
    expect(publicBaseUrl({})).toBeNull();
  });
});

describe("build-session imports", () => {
  it("keep each episode's companion with its script", async () => {
    const { parseAnswers } = await import("@/lib/content/batch-core");
    const [a] = parseAnswers(JSON.stringify([{ id: "P-ABCDEF", script: "A long enough script.", hook: "Hook.", companion: { steps: ["a", "b"], code: "", questions: [] } }]));
    expect(a.companion).toMatchObject({ steps: ["a", "b"] });
    const [b] = parseAnswers(JSON.stringify([{ id: "P-ABCDEF", script: "A long enough script.", hook: "Hook." }]));
    expect(b.companion).toBeUndefined();
  });

  it("show a code board from a written scene plan only with the episode's own lines", () => {
    const narr = ["Hello there friends", "First we keep the notes"];
    const base = [{ kind: "footage" as const, query: "a" }, { kind: "footage" as const, query: "b" }];
    const spec = [{ at: "First we keep the notes", board: { type: "code" as const, lines: ["client = chromadb.Client()"] } }];
    expect(placeScenes(base, narr, spec, { code: CODE })[1].kind).toBe("board");
    expect(placeScenes(base, narr, [{ at: "First we keep the notes", board: { type: "code" as const, lines: ["made_up()"] } }], { code: CODE })[1].kind).toBe("footage");
  });
});

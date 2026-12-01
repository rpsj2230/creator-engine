// Concept explainers: deep, simple posts that explain one technical idea
// completely, in plain words, around a diagram (the kind of explainer that
// does well on LinkedIn and YouTube: "8 steps to make your data AI-ready",
// "RAG vs CAG vs KAG", "how hybrid search works"). The planner takes a few
// each month for the technical campaign, skipping concepts already covered,
// and every writer (the app's AI and ChatGPT) follows the same teaching
// method. Videos draw each flow as boxes joined by arrows with dots moving
// along them. Pure and tested.

export type Explainer = {
  key: string;
  series: string;
  // A working title: what the viewer will understand.
  title: string;
  // The diagram: the steps in order (2 to 6, short words).
  flow: string[];
  // The everyday picture that carries the explanation.
  analogy: string;
  // What makes the explanation expert-level: well-established facts,
  // trade-offs and the insider point, given to the writer as notes.
  depth: string[];
  // Words that show the concept was already covered in a post title.
  covered: RegExp;
};

export const EXPLAINERS: Explainer[] = [
  // RAG, from zero to advanced.
  { key: "rag-basics", series: "RAG from zero", title: "RAG in plain words: how AI answers from your own documents", flow: ["Your question", "Search your docs", "Pick best parts", "AI writes answer", "Answer + source"], analogy: "an open-book exam: look up the right pages first, then answer", depth: ["The model does not learn your documents: it reads the parts found for each question, every time", "Answers can quote their source, so the reader can check them", "Best for private or fast-changing knowledge; it does not change how the model writes"], covered: /\b(rag|retrieval[- ]augmented)\b.*\b(plain words|explained|what is|how it works|basics)\b|\bwhat is rag\b/i },
  { key: "rag-parts", series: "RAG from zero", title: "The parts of a RAG system, one by one", flow: ["Data source", "Ingestion", "Embeddings", "Vector database", "Retriever", "LLM answer"], analogy: "a library: books arrive, are catalogued, shelved, and a librarian fetches the right ones", depth: ["Ingestion runs ahead of time; search and answering run for each question", "Most wrong answers are search problems, not model problems: the right text was never found"], covered: /\b(parts|components) of (a )?rag\b/i },
  { key: "ingestion", series: "RAG from zero", title: "The ingestion pipeline: load, clean, chunk, embed, store", flow: ["Load", "Clean", "Chunk", "Embed", "Store"], analogy: "preparing vegetables before cooking: wash, cut, label, put away", depth: ["Cleaning removes headers, footers, menus and duplicates that would pollute search", "Run it again when documents change, or update only what changed"], covered: /\bingestion\b/i },
  { key: "chunking", series: "RAG from zero", title: "Chunking: why AI cuts documents into pieces, and 4 ways to do it", flow: ["Long document", "Splitter", "Chunk 1", "Chunk 2", "Chunk 3"], analogy: "cutting a long book into index cards, each overlapping the last a little", depth: ["Common starting sizes are 256 to 1,024 tokens, often with a small overlap between pieces", "Too small loses context; too big blurs the match and wastes the model's attention", "Four ways: fixed size, overlapping, by meaning (semantic) and by structure (headings, then paragraphs)"], covered: /\bchunk(ing|s)?\b/i },
  { key: "embeddings", series: "RAG from zero", title: "Embeddings: how AI turns meaning into numbers", flow: ["Text", "Embedding model", "List of numbers", "Similar sits close"], analogy: "map coordinates for meaning: similar ideas sit near each other", depth: ["An embedding is a list of hundreds or thousands of numbers", "Closeness is measured by the angle between two lists (cosine similarity)", "Documents and questions must be turned into numbers by the same model"], covered: /\bembedding(s)?\b/i },
  { key: "vector-db", series: "RAG from zero", title: "Vector databases: search by meaning, not by matching words", flow: ["Question", "Turn into numbers", "Find nearest", "Top matches"], analogy: "a librarian who finds books on the same idea even when the titles differ", depth: ["It finds the nearest lists of numbers fast with an approximate index (HNSW is a common one)", "Common examples: pgvector, Qdrant, Pinecone, Chroma, Milvus", "Labels stored next to each piece let you filter before you search"], covered: /\bvector (database|db|store|search)s?\b/i },
  { key: "retrievers", series: "RAG from zero", title: "5 ways AI finds the right text: semantic, keyword, hybrid, filters, re-ranking", flow: ["Semantic search", "Keyword (BM25)", "Hybrid", "Metadata filter", "Re-ranking"], analogy: "five ways to find a book: by topic, by exact title, both, by shelf label, then picking the best", depth: ["Keyword search (BM25) is best for exact names, codes and numbers", "Semantic search is best when people use different words for the same thing", "A re-ranker reads the question and each result together and puts the best first"], covered: /\bretriev(er|al) (techniques|methods|types)\b|\bre-?rank/i },
  { key: "hybrid-search", series: "RAG from zero", title: "Hybrid search: keywords plus meaning, then re-ranking", flow: ["Your question", "Keyword + vector", "Re-ranker", "Top results", "AI answer"], analogy: "two shop assistants, one who knows product codes and one who knows what you mean, and a manager who picks the best", depth: ["Keywords catch exact terms such as error codes; vectors catch the same idea in other words", "The two result lists are merged (reciprocal rank fusion is a common way), then a re-ranker orders a short top list", "Re-ranking only the top few results keeps it fast"], covered: /\bhybrid search\b/i },
  { key: "advanced-rag", series: "RAG from zero", title: "Advanced RAG: rewrite the question, search many ways, compress, re-rank", flow: ["Rewrite question", "Search many ways", "Merge results", "Compress", "Answer"], analogy: "a good researcher who asks the question three ways before reading", depth: ["Query expansion adds related words the user did not type", "Multi-query searches several rewordings and merges the results", "Context compression keeps only the sentences that matter, so the model reads less and answers better"], covered: /\badvanced rag\b|\bquery expansion\b|\bmulti-?query\b/i },
  { key: "rag-eval", series: "RAG from zero", title: "Is your RAG any good? 6 checks in plain words", flow: ["Answer relevance", "Faithfulness", "Context precision", "Context recall", "Latency", "User feedback"], analogy: "marking an exam: right question answered, from the book, the right pages, all the pages, on time, student happy", depth: ["Faithfulness: is every claim in the answer supported by the text that was found", "Context precision: were the found pieces relevant; context recall: was everything needed found", "Keep a small set of real questions with expected answers and run it after every change"], covered: /\b(evaluat|metrics|faithfulness)\w*\b.*\brag\b|\brag\b.*\b(evaluat|metrics)\w*/i },
  { key: "rag-fixes", series: "RAG from zero", title: "Why RAG gives wrong answers, and the fix for each", flow: ["Messy data", "Bad chunks", "Weak embeddings", "No re-ranking"], analogy: "a kitchen: bad ingredients, badly cut, wrong labels, no taste test", depth: ["Messy data: clean it and remove duplicates", "Bad chunks: split by structure and keep a small overlap", "Weak search: try hybrid search and a better embedding model", "Wrong order: add a re-ranker"], covered: /\bwhy rag (fails|gives wrong)\b|\brag (mistakes|challenges|problems)\b/i },
  { key: "rag-prompt", series: "RAG from zero", title: "The RAG prompt that lets AI say “I don't know”", flow: ["Instructions", "Found context", "Question", "Grounded answer"], analogy: "telling a new colleague: answer only from this file, and say so when it isn't there", depth: ["Tell the model to answer only from the given context and to say “I don't know” when the answer is not there", "Ask it to name the source of each claim, so answers can be checked"], covered: /\bi don'?t know\b.*\b(ai|rag|prompt)\b|\brag prompt\b/i },
  // Making data ready for AI (8 steps).
  { key: "data-ready", series: "Make your data AI-ready", title: "8 steps to make your data AI-ready", flow: ["Parse", "Chunk", "Embed", "Add labels", "Mask personal data", "Keep fresh"], analogy: "getting a house ready for guests: tidy, sort, label, lock away valuables, keep it clean", depth: ["The 8 steps: parse, chunk, embed, add labels, define terms once (semantic layer), mask personal data, keep it fresh, test with real questions", "Most AI projects that disappoint fail on data, not on the model"], covered: /\bai-?ready\b|\bdata ready for ai\b/i },
  { key: "parsing", series: "Make your data AI-ready", title: "Document parsing: getting clean text out of PDFs and scans", flow: ["PDF, Word, web page", "Parser + OCR", "Clean text", "Tables + headings"], analogy: "copying notes from a messy whiteboard into a neat notebook", depth: ["OCR turns scanned pages into text", "Keep tables and headings: they carry meaning that plain text loses"], covered: /\b(document )?parsing\b|\bocr\b/i },
  { key: "metadata", series: "Make your data AI-ready", title: "Metadata: the labels that help AI find and cite the right text", flow: ["Chunk", "Add labels", "Source, date, owner", "Filter + cite"], analogy: "labels on a file: who wrote it, when, which department", depth: ["Labels such as source, date, department and owner let you filter before searching and cite after", "An answer from an outdated document can be filtered out by its date"], covered: /\bmetadata\b/i },
  { key: "semantic-layer", series: "Make your data AI-ready", title: "A semantic layer: one meaning for every number your AI quotes", flow: ["Orders, customers", "Semantic layer", "One definition", "AI agent answers"], analogy: "a shared dictionary so everyone means the same thing by “revenue”", depth: ["Each business term (revenue, active user) is defined once", "Every report and AI agent then calculates it the same way, so numbers agree"], covered: /\bsemantic layer\b/i },
  { key: "pii", series: "Make your data AI-ready", title: "PII masking: hide personal data before AI sees it", flow: ["Raw record", "Find names, emails", "Mask them", "Safe record", "AI model"], analogy: "blacking out phone numbers before sharing a document", depth: ["Find names, emails, phone numbers and ID numbers, and replace them with placeholders before text reaches a model", "Do it before storing pieces for search, not after"], covered: /\bpii\b|\bmask(ing)? personal\b/i },
  { key: "cdc", series: "Make your data AI-ready", title: "Keeping AI answers fresh: change data capture in plain words", flow: ["Source database", "Change spotted", "Insert, update, delete", "Index updated"], analogy: "a shop updating its price tags the moment prices change", depth: ["Change data capture streams every insert, update and delete from the source", "The search index stays current without rebuilding everything each night"], covered: /\bchange data capture\b|\bcdc\b/i },
  { key: "eval-sets", series: "Make your data AI-ready", title: "Eval datasets: test questions that tell you if your AI is right", flow: ["Questions", "Expected answers", "Run your AI", "Score", "Improve"], analogy: "a practice exam with the answer key", depth: ["Each test: a real question, the expected answer and where that answer lives", "Run them after every change to catch answers that got worse"], covered: /\beval(uation)? (dataset|set)s?\b|\bgolden (set|dataset)\b/i },
  // Comparisons.
  { key: "ai-agentic-rag", series: "Compare", title: "Traditional AI vs agentic AI vs agentic RAG", flow: ["Traditional: train, predict", "Agentic: plan, act, check", "Agentic RAG: look up, act, verify"], analogy: "a calculator, an assistant who runs errands, and an assistant who checks the files before acting", depth: ["Traditional AI: one model trained for one task, on fixed data", "Agentic AI: plans steps and uses tools to act", "Agentic RAG: an AI agent that decides what to look up, checks it, then acts"], covered: /\btraditional ai\b.*\bagentic\b|\bagentic rag\b/i },
  { key: "rag-cag-kag", series: "Compare", title: "RAG vs CAG vs KAG: three ways AI uses outside knowledge", flow: ["RAG: search each time", "CAG: preload once", "KAG: follow a knowledge graph"], analogy: "looking things up, memorising a short book, and following a family tree", depth: ["RAG: large, changing knowledge; search for the best pieces for each question", "CAG: small, stable knowledge loaded into the model's context once and reused (fast, no search step)", "KAG: facts linked as a knowledge graph of people, things and relations, for questions that need several hops"], covered: /\bcag\b|\bkag\b/i },
  { key: "prompt-rag-tune", series: "Compare", title: "Prompting, RAG or fine-tuning: which one do you need?", flow: ["Prompting: better asking", "RAG: give it your files", "Fine-tuning: retrain it"], analogy: "giving clearer instructions, handing over a reference file, or sending someone on a course", depth: ["Start with better prompts: free and instant", "Use RAG for private or changing facts", "Fine-tune for a consistent style or format, not to add fresh facts"], covered: /\bfine-?tun(e|ing)\b/i },
  // Agents.
  { key: "agent-loop", series: "AI agents", title: "How an AI agent works: plan, act, check, repeat", flow: ["Goal", "Plan", "Use a tool", "Check result", "Next step or done"], analogy: "a new assistant with a to-do list who ticks off one task at a time", depth: ["The loop repeats until the goal is met or a limit is reached", "Tools are actions the model can call: search, calendar, email, code", "Guardrails: step limits and asking a person before risky actions"], covered: /\bhow (an )?ai agents? works?\b|\bagent loop\b/i },
];

// The concepts for a month: those not yet covered by a post title, taken a
// few at a time and moving on each month (the list starts again at the top).
export function explainersFor(monthIso: string, coveredTitles: string[], count = 4): Explainer[] {
  const open = EXPLAINERS.filter((e) => !coveredTitles.some((t) => e.covered.test(t)));
  const pool = open.length > 0 ? open : EXPLAINERS;
  const [year, month] = monthIso.split("-").map(Number);
  const start = ((year * 12 + (month - 1)) * count) % pool.length;
  return Array.from({ length: Math.min(count, pool.length) }, (_, i) => pool[(start + i) % pool.length]);
}

// A carousel finishes its concept within this many slides.
export const CAROUSEL_MAX_SLIDES = 8;

// How every concept explainer is planned (added to the monthly plan).
export function explainerRule(list: Explainer[]): string {
  if (list.length === 0) return "";
  return [
    "Concept explainers (required): the technical campaign must include deep, simple explainers in the style of the best infographic teachers. Each takes ONE concept and explains the whole of it at expert level, in plain words, built around a flow diagram the video draws as boxes joined by moving arrows. This month's concepts (each with its flow, an everyday picture and the points that make it expert-level; you may sharpen the titles):",
    ...list.map((e) => `- ${e.title} | flow: ${e.flow.join(" → ")} | picture: ${e.analogy}${e.depth.length ? ` | depth: ${e.depth.join("; ")}` : ""}`),
    `Choose each idea's format by what the concept needs: a carousel when it is a flow of steps people will want to save (it must finish within ${CAROUSEL_MAX_SLIDES} slides); a short video for one idea, one step or one comparison; a long video when it needs worked examples, trade-offs and a walk through the whole system. Put the concept's depth points in the idea's angle. Build from basics to advanced, and never repeat a concept already posted: go one level deeper instead.`,
  ].join("\n");
}

// How every technical post is taught, by every writer (the app's AI and
// ChatGPT): the whole concept, at expert level, in plain words, around a flow.
export const EXPLAINER_METHOD =
  "Teach it like the best teacher in the field explaining to a smart friend with no technical background: plain words, but expert-level substance, so that by the end the viewer truly understands the concept, could explain it to a friend, and could make a decision with it. In this order: (1) the hook: the viewer's problem or a surprising fact; (2) why it matters to them, in one line; (3) one everyday picture that carries the whole explanation (an open-book exam, a library, a kitchen), used again at each step; (4) how it works as a flow of 3 to 6 named steps, in order, each in one plain sentence with a tiny concrete example (\"Step two, chunk: cut a 40-page HR handbook into small pieces\") and why that step exists (what breaks without it); say each step's name plainly, because the flow is drawn on screen as boxes joined by moving arrows while you say it; (5) the expert layer: one real trade-off, the well-established specifics practitioners use (for example common chunk sizes, BM25 for keyword search, cosine similarity), each explained in plain words, and one insider tip; (6) the most common mistake; (7) a one-line recap that repeats the flow (\"So: load, clean, chunk, embed, store.\"); then the call to action. Make it worth sharing: one memorable line or picture people will repeat, and invite them to send it to a friend who is learning this or to save it. Explain every technical term the first time you use it; no dumbing down, no fluff. Only well-established facts: no invented numbers, benchmarks or quotes; name tools only as common examples.";

// The same method, fitted to each format: a carousel finishes within 8
// slides; a video's length follows what the concept needs.
export function explainerFormatNote(format: string): string {
  switch (format) {
    case "short_video":
      return "As a short video: one concept with a flow of 3 to 5 steps, or one step or one comparison in depth. Its length follows what the concept needs (this replaces the word range above): about 45 to 80 seconds (110 to 185 words), never padded, never missing a step the concept needs.";
    case "carousel":
      return `As a carousel: at most ${CAROUSEL_MAX_SLIDES} slides, never more, and the concept finishes within them. Slide 1 the promise (the hook); slide 2 the everyday picture and why it matters; slides 3 to 6 the steps, one per slide, its heading "Step 2 · Chunk" and two short lines (what it does and why, a tiny example), pairing steps when there are more than four; slide 7 the whole flow on one line joined by arrows ("Load → Clean → Chunk → Embed → Store") with the expert tip or the common mistake; slide 8 the recap and the call to action (save it, send it to a friend who is learning this).`;
    case "long_video":
      return "As a long video: its length follows the concept, about 6 to 10 minutes (1,000 to 1,600 words). One chapter per step or idea; each chapter says what it is, why it exists, a worked example, the trade-off or the common mistake; end with the whole flow as a recap.";
    default:
      return "";
  }
}

// Notes for the writer when a post's title is one of the concepts: its flow,
// its everyday picture and the points that make it expert-level.
export function explainerNotes(title: string, angle?: string | null): string {
  const text = `${title} ${angle ?? ""}`;
  const e = EXPLAINERS.find((x) => x.covered.test(text));
  if (!e) return "";
  return [`Concept notes (well established; use them): flow: ${e.flow.join(" → ")}.`, `Everyday picture: ${e.analogy}.`, e.depth.length ? `Expert points to explain in plain words: ${e.depth.join("; ")}.` : ""].filter(Boolean).join(" ");
}

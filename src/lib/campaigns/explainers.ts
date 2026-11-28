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
  // Words that show the concept was already covered in a post title.
  covered: RegExp;
};

export const EXPLAINERS: Explainer[] = [
  // RAG, from zero to advanced.
  { key: "rag-basics", series: "RAG from zero", title: "RAG in plain words: how AI answers from your own documents", flow: ["Your question", "Search your docs", "Pick best parts", "AI writes answer", "Answer + source"], analogy: "an open-book exam: look up the right pages first, then answer", covered: /\b(rag|retrieval[- ]augmented)\b.*\b(plain words|explained|what is|how it works|basics)\b|\bwhat is rag\b/i },
  { key: "rag-parts", series: "RAG from zero", title: "The parts of a RAG system, one by one", flow: ["Data source", "Ingestion", "Embeddings", "Vector database", "Retriever", "LLM answer"], analogy: "a library: books arrive, are catalogued, shelved, and a librarian fetches the right ones", covered: /\b(parts|components) of (a )?rag\b/i },
  { key: "ingestion", series: "RAG from zero", title: "The ingestion pipeline: load, clean, chunk, embed, store", flow: ["Load", "Clean", "Chunk", "Embed", "Store"], analogy: "preparing vegetables before cooking: wash, cut, label, put away", covered: /\bingestion\b/i },
  { key: "chunking", series: "RAG from zero", title: "Chunking: why AI cuts documents into pieces, and 4 ways to do it", flow: ["Long document", "Splitter", "Chunk 1", "Chunk 2", "Chunk 3"], analogy: "cutting a long book into index cards, each overlapping the last a little", covered: /\bchunk(ing|s)?\b/i },
  { key: "embeddings", series: "RAG from zero", title: "Embeddings: how AI turns meaning into numbers", flow: ["Text", "Embedding model", "List of numbers", "Similar sits close"], analogy: "map coordinates for meaning: similar ideas sit near each other", covered: /\bembedding(s)?\b/i },
  { key: "vector-db", series: "RAG from zero", title: "Vector databases: search by meaning, not by matching words", flow: ["Question", "Turn into numbers", "Find nearest", "Top matches"], analogy: "a librarian who finds books on the same idea even when the titles differ", covered: /\bvector (database|db|store|search)s?\b/i },
  { key: "retrievers", series: "RAG from zero", title: "5 ways AI finds the right text: semantic, keyword, hybrid, filters, re-ranking", flow: ["Semantic search", "Keyword (BM25)", "Hybrid", "Metadata filter", "Re-ranking"], analogy: "five ways to find a book: by topic, by exact title, both, by shelf label, then picking the best", covered: /\bretriev(er|al) (techniques|methods|types)\b|\bre-?rank/i },
  { key: "hybrid-search", series: "RAG from zero", title: "Hybrid search: keywords plus meaning, then re-ranking", flow: ["Your question", "Keyword + vector", "Re-ranker", "Top results", "AI answer"], analogy: "two shop assistants, one who knows product codes and one who knows what you mean, and a manager who picks the best", covered: /\bhybrid search\b/i },
  { key: "advanced-rag", series: "RAG from zero", title: "Advanced RAG: rewrite the question, search many ways, compress, re-rank", flow: ["Rewrite question", "Search many ways", "Merge results", "Compress", "Answer"], analogy: "a good researcher who asks the question three ways before reading", covered: /\badvanced rag\b|\bquery expansion\b|\bmulti-?query\b/i },
  { key: "rag-eval", series: "RAG from zero", title: "Is your RAG any good? 6 checks in plain words", flow: ["Answer relevance", "Faithfulness", "Context precision", "Context recall", "Latency", "User feedback"], analogy: "marking an exam: right question answered, from the book, the right pages, all the pages, on time, student happy", covered: /\b(evaluat|metrics|faithfulness)\w*\b.*\brag\b|\brag\b.*\b(evaluat|metrics)\w*/i },
  { key: "rag-fixes", series: "RAG from zero", title: "Why RAG gives wrong answers, and the fix for each", flow: ["Messy data", "Bad chunks", "Weak embeddings", "No re-ranking"], analogy: "a kitchen: bad ingredients, badly cut, wrong labels, no taste test", covered: /\bwhy rag (fails|gives wrong)\b|\brag (mistakes|challenges|problems)\b/i },
  { key: "rag-prompt", series: "RAG from zero", title: "The RAG prompt that lets AI say “I don't know”", flow: ["Instructions", "Found context", "Question", "Grounded answer"], analogy: "telling a new colleague: answer only from this file, and say so when it isn't there", covered: /\bi don'?t know\b.*\b(ai|rag|prompt)\b|\brag prompt\b/i },
  // Making data ready for AI (8 steps).
  { key: "data-ready", series: "Make your data AI-ready", title: "8 steps to make your data AI-ready", flow: ["Parse", "Chunk", "Embed", "Add labels", "Mask personal data", "Keep fresh"], analogy: "getting a house ready for guests: tidy, sort, label, lock away valuables, keep it clean", covered: /\bai-?ready\b|\bdata ready for ai\b/i },
  { key: "parsing", series: "Make your data AI-ready", title: "Document parsing: getting clean text out of PDFs and scans", flow: ["PDF, Word, web page", "Parser + OCR", "Clean text", "Tables + headings"], analogy: "copying notes from a messy whiteboard into a neat notebook", covered: /\b(document )?parsing\b|\bocr\b/i },
  { key: "metadata", series: "Make your data AI-ready", title: "Metadata: the labels that help AI find and cite the right text", flow: ["Chunk", "Add labels", "Source, date, owner", "Filter + cite"], analogy: "labels on a file: who wrote it, when, which department", covered: /\bmetadata\b/i },
  { key: "semantic-layer", series: "Make your data AI-ready", title: "A semantic layer: one meaning for every number your AI quotes", flow: ["Orders, customers", "Semantic layer", "One definition", "AI agent answers"], analogy: "a shared dictionary so everyone means the same thing by “revenue”", covered: /\bsemantic layer\b/i },
  { key: "pii", series: "Make your data AI-ready", title: "PII masking: hide personal data before AI sees it", flow: ["Raw record", "Find names, emails", "Mask them", "Safe record", "AI model"], analogy: "blacking out phone numbers before sharing a document", covered: /\bpii\b|\bmask(ing)? personal\b/i },
  { key: "cdc", series: "Make your data AI-ready", title: "Keeping AI answers fresh: change data capture in plain words", flow: ["Source database", "Change spotted", "Insert, update, delete", "Index updated"], analogy: "a shop updating its price tags the moment prices change", covered: /\bchange data capture\b|\bcdc\b/i },
  { key: "eval-sets", series: "Make your data AI-ready", title: "Eval datasets: test questions that tell you if your AI is right", flow: ["Questions", "Expected answers", "Run your AI", "Score", "Improve"], analogy: "a practice exam with the answer key", covered: /\beval(uation)? (dataset|set)s?\b|\bgolden (set|dataset)\b/i },
  // Comparisons.
  { key: "ai-agentic-rag", series: "Compare", title: "Traditional AI vs agentic AI vs agentic RAG", flow: ["Traditional: train, predict", "Agentic: plan, act, check", "Agentic RAG: look up, act, verify"], analogy: "a calculator, an assistant who runs errands, and an assistant who checks the files before acting", covered: /\btraditional ai\b.*\bagentic\b|\bagentic rag\b/i },
  { key: "rag-cag-kag", series: "Compare", title: "RAG vs CAG vs KAG: three ways AI uses outside knowledge", flow: ["RAG: search each time", "CAG: preload once", "KAG: follow a knowledge graph"], analogy: "looking things up, memorising a short book, and following a family tree", covered: /\bcag\b|\bkag\b/i },
  { key: "prompt-rag-tune", series: "Compare", title: "Prompting, RAG or fine-tuning: which one do you need?", flow: ["Prompting: better asking", "RAG: give it your files", "Fine-tuning: retrain it"], analogy: "giving clearer instructions, handing over a reference file, or sending someone on a course", covered: /\bfine-?tun(e|ing)\b/i },
  // Agents.
  { key: "agent-loop", series: "AI agents", title: "How an AI agent works: plan, act, check, repeat", flow: ["Goal", "Plan", "Use a tool", "Check result", "Next step or done"], analogy: "a new assistant with a to-do list who ticks off one task at a time", covered: /\bhow (an )?ai agents? works?\b|\bagent loop\b/i },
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

// How every concept explainer is planned (added to the monthly plan).
export function explainerRule(list: Explainer[]): string {
  if (list.length === 0) return "";
  return [
    "Concept explainers (required): the technical campaign must include deep, simple explainers in the style of the best infographic teachers. Each takes ONE concept and explains the whole of it in plain words, built around a flow diagram the video draws as boxes joined by moving arrows. This month's concepts (each with its flow and an everyday picture; you may sharpen the titles):",
    ...list.map((e) => `- ${e.title} | flow: ${e.flow.join(" → ")} | picture: ${e.analogy}`),
    "For each concept plan a carousel (the whole flow, one step per slide), and for the bigger ones a short video on one step or one comparison; one concept a month may be a long video that goes deep. Build from basics to advanced, and never repeat a concept already posted: go one level deeper instead. Give each idea its format.",
  ].join("\n");
}

// How every technical post is taught, by every writer (the app's AI and
// ChatGPT): the whole concept, in plain words, around a flow.
export const EXPLAINER_METHOD =
  "Teach it like a patient teacher explaining to a smart friend with no technical background, so they understand the whole concept, not just its name, in this order: (1) the hook: the viewer's problem or a surprising fact; (2) why it matters to them, in one line; (3) one everyday picture that carries the whole explanation (an open-book exam, a library, a kitchen), used again at each step; (4) how it works as a flow of 3 to 6 named steps, in order, each in one plain sentence with a tiny concrete example (\"Step two, chunk: cut a 40-page HR handbook into small pieces\"); say each step's name plainly, because the flow is drawn on screen as boxes joined by moving arrows while you say it; (5) when to use it and when not, or how it differs from the closest alternative; (6) the most common mistake; (7) a one-line recap that repeats the flow (\"So: load, clean, chunk, embed, store.\"); then the call to action. Explain every technical term in plain words the first time you use it. Only well-established facts: no invented numbers, benchmarks or quotes; name tools only as common examples.";

// The same method, fitted to each format.
export function explainerFormatNote(format: string): string {
  switch (format) {
    case "short_video":
      return "As a short video: one concept and one flow of 3 to 5 steps; keep (5) to one sentence or leave it out if there is no room.";
    case "carousel":
      return "As a carousel: slide 1 the promise; slide 2 the everyday picture; then one slide per step, its heading \"Step 2 · Chunk\" and two short lines (what it does, a tiny example), pairing steps when there are more than four; then a slide with the whole flow on one line joined by arrows (\"Load → Clean → Chunk → Embed → Store\") and the common mistake; the last slide the call to action (save it, share it).";
    case "long_video":
      return "As a long video: one chapter per step or idea; each chapter says what it is, why it matters, a worked example and the common mistake; end with the whole flow as a recap.";
    default:
      return "";
  }
}

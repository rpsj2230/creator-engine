// Reading a model's reply, and deciding how much room to give it. Pure, so the
// rules can be tested without a provider.

// Many current models think before they answer, and the thinking is counted
// against the same limit as the answer. A limit sized for the answer alone
// (a few hundred tokens for a short script) is then used up before a single
// word is written, and the reply comes back empty. So every request is given
// generous room; how long the answer should be is set by the instructions.
export const MIN_OUTPUT_TOKENS = 4096;
export const MAX_OUTPUT_TOKENS = 16384;

export function outputLimit(requested?: number): number {
  const wanted = requested && requested > 0 ? requested : 1024;
  return Math.min(MAX_OUTPUT_TOKENS, Math.max(MIN_OUTPUT_TOKENS, Math.round(wanted * 4)));
}

// A provider refusing the request because the limit is more than this model
// allows (or does not fit beside the prompt). The request is then sent again
// with the smaller limit that was originally asked for.
export function isLimitRefusal(status: number | null, message: string): boolean {
  return (status === 400 || status === 422) && /max_?(completion_)?tokens|maximum (context|number of tokens)|context (length|window)|too many tokens|reduce the length/i.test(message);
}

export type Reply = { text: string; cutOff: boolean; thoughtOnly: boolean };

function contentText(content: unknown): string {
  if (typeof content === "string") return content;
  // Some providers return the answer as a list of parts.
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part === "string" ? part : part && typeof part === "object" && typeof (part as { text?: unknown }).text === "string" ? (part as { text: string }).text : ""))
      .join("");
  }
  return "";
}

// Thinking written into the answer itself is removed: a closed block is
// dropped, and an unfinished one means the answer never started.
export function stripThinking(text: string): string {
  const closed = text.replace(/<think(ing)?>[\s\S]*?<\/think(ing)?>/gi, "");
  const open = closed.search(/<think(ing)?>/i);
  return (open >= 0 ? closed.slice(0, open) : closed).trim();
}

export function readReply(data: unknown): Reply {
  const choice = (data as { choices?: { message?: Record<string, unknown>; finish_reason?: unknown }[] } | null)?.choices?.[0];
  const message = choice?.message ?? {};
  const text = stripThinking(contentText(message.content));
  const thought = [message.reasoning_content, message.reasoning].some((r) => typeof r === "string" && r.trim() !== "");
  return { text, cutOff: choice?.finish_reason === "length", thoughtOnly: text === "" && (thought || contentText(message.content).trim() !== "") };
}

// Why a reply had no text, in words the owner can act on.
export function emptyReplyReason(reply: Reply): string {
  return reply.cutOff || reply.thoughtOnly ? "The model used all its room thinking and wrote no answer" : "The provider returned an empty response";
}

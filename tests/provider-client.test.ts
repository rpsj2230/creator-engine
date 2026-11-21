import { afterEach, describe, expect, it, vi } from "vitest";
import { chat, listModels, ProviderError } from "@/lib/ai/openai-compatible";

const respond = (status: number, body: unknown) =>
  vi.fn(async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status }));

afterEach(() => vi.unstubAllGlobals());

describe("chat", () => {
  it("calls the chat completions endpoint with the key and returns text and token usage", async () => {
    const fetchMock = respond(200, { choices: [{ message: { content: "hello" } }], usage: { prompt_tokens: 12, completion_tokens: 3 } });
    vi.stubGlobal("fetch", fetchMock);
    const result = await chat("https://api.test/v1/", "secret-key", "model-a", [{ role: "user", content: "hi" }], { temperature: 0.2 });
    expect(result).toEqual({ text: "hello", inputTokens: 12, outputTokens: 3 });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.test/v1/chat/completions");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer secret-key");
    expect(JSON.parse(init.body as string)).toMatchObject({ model: "model-a", temperature: 0.2 });
  });

  it("reports rate limiting distinctly so the gateway can fall back", async () => {
    vi.stubGlobal("fetch", respond(429, "slow down"));
    const error = await chat("https://api.test/v1", "k", "m", []).catch((e) => e);
    expect(error).toBeInstanceOf(ProviderError);
    expect(error.rateLimited).toBe(true);
    expect(error.status).toBe(429);
  });

  it("treats an empty answer as a failure rather than returning nothing", async () => {
    vi.stubGlobal("fetch", respond(200, { choices: [{ message: { content: "  " } }] }));
    await expect(chat("https://api.test/v1", "k", "m", [])).rejects.toThrow(/empty response/);
  });

  it("turns network failures into provider errors", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("fetch failed"); }));
    const error = await chat("https://api.test/v1", "k", "m", []).catch((e) => e);
    expect(error).toBeInstanceOf(ProviderError);
    expect(error.rateLimited).toBe(false);
  });
});

describe("listModels", () => {
  it("reads model ids from either response shape and strips prefixes", async () => {
    vi.stubGlobal("fetch", respond(200, { data: [{ id: "models/zeta" }, { id: "alpha" }, { name: "no-id" }] }));
    expect(await listModels("https://api.test/v1", "k")).toEqual(["alpha", "zeta"]);
    vi.stubGlobal("fetch", respond(200, [{ id: "solo" }]));
    expect(await listModels("https://api.test/v1", "k")).toEqual(["solo"]);
  });
});

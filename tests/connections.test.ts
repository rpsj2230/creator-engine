import { describe, expect, it } from "vitest";
import { aiRows, fromCheck, presetHost, sortRows, summary, type ConnRow, type Preset, type SavedProvider } from "@/lib/connections-core";

const presets: Preset[] = [
  { id: "gemini", name: "Google Gemini", base_url: "https://generativelanguage.googleapis.com/v1beta/openai" },
  { id: "openrouter", name: "OpenRouter", base_url: "https://openrouter.ai/api/v1" },
  { id: "cloudflare", name: "Cloudflare Workers AI", base_url: "https://api.cloudflare.com/client/v4/accounts/YOUR_ACCOUNT_ID/ai/v1" },
  { id: "nvidia", name: "NVIDIA NIM", base_url: "https://integrate.api.nvidia.com/v1" },
  { id: "ollama", name: "Ollama", base_url: "https://YOUR-LINK.trycloudflare.com/v1" },
  { id: "lmstudio", name: "LM Studio", base_url: "https://YOUR-LINK.trycloudflare.com/v1" },
  { id: "custom", name: "Other", base_url: "https://example.com/v1" },
];
const saved = (name: string, base_url: string, extra: Partial<SavedProvider> = {}): SavedProvider => ({ name, base_url, enabled: true, has_key: true, last_status: "ok", last_error: null, ...extra });

describe("connections", () => {
  it("maps System check states", () => {
    expect(fromCheck("ok")).toBe("ok");
    expect(fromCheck("problem")).toBe("needs");
    expect(fromCheck("attention")).toBe("warn");
    expect(fromCheck("off")).toBe("off");
    expect(fromCheck("off", true)).toBe("optional");
  });

  it("recognises providers by address", () => {
    expect(presetHost("https://openrouter.ai/api/v1")).toBe("openrouter.ai");
    expect(presetHost("https://abc-def.trycloudflare.com/v1")).toBe("your-computer");
    expect(presetHost("https://api.cloudflare.com/client/v4/accounts/YOUR_ACCOUNT_ID/ai/v1")).toBe("cloudflare.com");
  });

  it("lists only the AI providers added to the app, named after the well-known service", () => {
    const rows = aiRows(presets, [
      saved("OpenRouter", "https://openrouter.ai/api/v1"),
      saved("NVIDIA", "https://integrate.api.nvidia.com/v1", { enabled: false }),
      saved("My Ollama", "https://abc.trycloudflare.com/v1", { has_key: false }),
      saved("Anthropic (Claude)", "https://api.anthropic.com/v1", { last_status: "error", last_error: "credit balance too low" }),
    ]);
    const by = Object.fromEntries(rows.map((r) => [r.name, r.state]));
    expect(by).toEqual({ OpenRouter: "ok", "NVIDIA NIM": "off", "Your computer (Ollama / LM Studio)": "connect", "Anthropic (Claude)": "warn" });
    // Services never added (Gemini, Cloudflare Workers AI) are not listed.
    expect(rows.some((r) => /Gemini|Cloudflare/.test(r.name))).toBe(false);
  });

  it("puts what needs you first and counts each state", () => {
    const row = (key: string, state: ConnRow["state"]): ConnRow => ({ key, group: "ai", name: key, purpose: "", state, detail: "" });
    const rows = [row("a", "ok"), row("b", "optional"), row("c", "needs"), row("d", "warn"), row("e", "connect")];
    expect(sortRows(rows).map((r) => r.key)).toEqual(["c", "d", "e", "a", "b"]);
    expect(summary(rows)).toEqual({ ok: 1, needs: 1, warn: 1, connect: 1, off: 0, optional: 1 });
  });
});

// Starting values for well-known providers. All but Anthropic have free tiers. Limits are
// conservative defaults; free quotas change, so the owner should confirm
// them on the provider's own limits page and adjust in the app.
export type ProviderPreset = {
  id: string;
  name: string;
  base_url: string;
  requests_per_minute: number | null;
  requests_per_day: number | null;
  key_url: string;
  note: string;
};

export const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    id: "gemini",
    name: "Google Gemini",
    base_url: "https://generativelanguage.googleapis.com/v1beta/openai",
    requests_per_minute: 5,
    requests_per_day: 100,
    key_url: "https://aistudio.google.com/apikey",
    note: "Free tier prompts may be used by Google to improve its products.",
  },
  {
    id: "groq",
    name: "Groq",
    base_url: "https://api.groq.com/openai/v1",
    requests_per_minute: 30,
    requests_per_day: 1000,
    key_url: "https://console.groq.com/keys",
    note: "Limits are per model; the values here are a shared safe ceiling.",
  },
  {
    id: "cerebras",
    name: "Cerebras",
    base_url: "https://api.cerebras.ai/v1",
    requests_per_minute: 5,
    requests_per_day: 500,
    key_url: "https://cloud.cerebras.ai",
    note: "No longer free for good: a 30-day trial with $5 of credit, then pay as you go (no daily caps). Limits are per model.",
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    base_url: "https://openrouter.ai/api/v1",
    requests_per_minute: 20,
    requests_per_day: 50,
    key_url: "https://openrouter.ai/keys",
    note: "Strong free models end in :free. Their allowance is for the whole account: 20 a minute and 50 a day, or 1,000 a day once you have bought $10 of credit (the free models stay free).",
  },
  {
    id: "cloudflare",
    name: "Cloudflare Workers AI",
    base_url: "https://api.cloudflare.com/client/v4/accounts/YOUR_ACCOUNT_ID/ai/v1",
    requests_per_minute: 20,
    requests_per_day: 300,
    key_url: "https://dash.cloudflare.com/profile/api-tokens",
    note: "Replace YOUR_ACCOUNT_ID in the address with your Cloudflare account ID.",
  },
  {
    id: "nvidia",
    name: "NVIDIA NIM",
    base_url: "https://integrate.api.nvidia.com/v1",
    requests_per_minute: 40,
    requests_per_day: null,
    key_url: "https://build.nvidia.com",
    note: "Free API access to strong open models (Llama, DeepSeek, Qwen, Nemotron). Create a key at build.nvidia.com.",
  },
  {
    id: "ollama",
    name: "Ollama (your computer)",
    base_url: "https://YOUR-LINK.trycloudflare.com/v1",
    requests_per_minute: null,
    requests_per_day: null,
    key_url: "https://ollama.com/download",
    note: "Free, private and without limits; answers only while your computer is on. Install Ollama, run: ollama pull qwen2.5:14b (or another model), then: cloudflared tunnel --url http://localhost:11434 . Put the https link it prints, followed by /v1, as the API address below, save any word (for example local-model) as the key, press Load model list, and mark the model Strong so it can write posts.",
  },
  {
    id: "lmstudio",
    name: "LM Studio (your computer)",
    base_url: "https://YOUR-LINK.trycloudflare.com/v1",
    requests_per_minute: null,
    requests_per_day: null,
    key_url: "https://lmstudio.ai",
    note: "Free, private and without limits; answers only while your computer is on. In LM Studio, download a model and start the server (Developer tab), then run: cloudflared tunnel --url http://localhost:1234 . Put the https link it prints, followed by /v1, as the API address below, save any word (for example local-model) as the key, press Load model list, and mark the model Strong so it can write posts.",
  },
  {
    id: "custom",
    name: "Custom provider",
    base_url: "https://",
    requests_per_minute: null,
    requests_per_day: null,
    key_url: "",
    note: "Any service with an OpenAI-compatible chat API.",
  },
  {
    id: "anthropic",
    name: "Anthropic (Claude)",
    base_url: "https://api.anthropic.com",
    requests_per_minute: 50,
    requests_per_day: null,
    key_url: "https://platform.claude.com/settings/keys",
    note: "Paid: Anthropic's API has no free tier, and every request is billed to your Anthropic account. Models arrive switched off; enable only the ones you choose to pay for, and place them after your free models in each agent's order if you want them used only when the free ones fail.",
  },
];

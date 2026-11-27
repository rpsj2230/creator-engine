export type ModelTier = "fast" | "strong";

export type Provider = {
  id: string;
  name: string;
  base_url: string;
  enabled: boolean;
  priority: number;
  requests_per_minute: number | null;
  requests_per_day: number | null;
  allow_personal_data: boolean;
  has_key: boolean;
};

export type Model = {
  id: string;
  provider_id: string;
  model_id: string;
  tier: ModelTier;
  family: string;
  priority: number;
  enabled: boolean;
  input_cost_per_mtok: number;
  output_cost_per_mtok: number;
};

export type ProviderUsage = { lastMinute: number; today: number };

export type Agent = {
  key: string;
  name: string;
  responsibility: string;
  system_prompt: string;
  tier: ModelTier;
  independent_of: string | null;
  temperature: number;
  needs_personal_knowledge: boolean;
  enabled: boolean;
};

// A message is plain text, or — for a model that can see — text and images.
export type ContentPart = { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } };
export type ChatMessage = { role: "system" | "user" | "assistant"; content: string | ContentPart[] };

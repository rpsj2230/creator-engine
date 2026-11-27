export type Provenance =
  | "owner_confirmed"
  | "approved_decision"
  | "verified_research"
  | "ai_observation"
  | "ai_assumption"
  | "recommendation_pending";

export type ApprovalStatus = "draft" | "proposed" | "approved" | "rejected" | "superseded";
export type DocumentKind = "constitution" | "dna" | "strategy";
export type MemberRole = "owner" | "editor" | "viewer";

export type Brand = {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  timezone: string;
  languages: string[];
  primary_language: string;
  publishing_paused: boolean;
};

export type DocumentSection = {
  key: string;
  title: string;
  body: string;
  provenance: Provenance;
};

export type DocumentContent = {
  sections: DocumentSection[];
  open_items: string[];
};

export type BrandDocument = {
  id: string;
  brand_id: string;
  kind: DocumentKind;
  version: number;
  status: ApprovalStatus;
  content: DocumentContent;
  summary: string | null;
  source: string | null;
  reason: string | null;
  approved_at: string | null;
  created_at: string;
};

export type Pillar = {
  id: string;
  brand_id: string;
  parent_id: string | null;
  name: string;
  slug: string;
  description: string | null;
  target_share: number;
  sort_order: number;
  provenance: Provenance;
  status: ApprovalStatus;
};

export type DiscoveryQuestion = {
  id: string;
  brand_id: string | null;
  stage: string;
  stage_order: number;
  sort_order: number;
  key: string;
  prompt: string;
  help_text: string | null;
  answer_type: "text" | "long_text" | "single_choice" | "multi_choice" | "allocation";
  options: string[] | null;
};

export type DiscoveryAnswer = {
  question_id: string;
  status: "answered" | "skipped";
  answer: string | string[] | null;
};

export const PROVENANCE_LABEL: Record<Provenance, string> = {
  owner_confirmed: "Confirmed by owner",
  approved_decision: "Approved decision",
  verified_research: "Verified research",
  ai_observation: "AI observation",
  ai_assumption: "AI assumption",
  recommendation_pending: "Awaiting approval",
};

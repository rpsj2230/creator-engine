// Starting points offered when a brand is created. A template only proposes
// pillars; nothing becomes authoritative until the owner approves the Brand
// Constitution, and every share can be changed afterwards.
import { OWN_TEMPLATES } from "./templates-own";

export type PillarTemplate = {
  name: string;
  slug: string;
  description: string;
  share: number;
  children: { name: string; slug: string; share: number }[];
};

export type BrandTemplate = {
  id: string;
  label: string;
  description: string;
  pillars: PillarTemplate[];
};

export const BRAND_TEMPLATES: BrandTemplate[] = [
  {
    id: "blank",
    label: "Blank brand",
    description: "No pillars proposed. Define everything through Brand Discovery.",
    pillars: [],
  },
  // Templates of this installation's own brands (empty in the client template).
  ...OWN_TEMPLATES,
];

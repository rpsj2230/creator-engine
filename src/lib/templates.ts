// Starting points offered when a brand is created. A template only proposes
// pillars; nothing becomes authoritative until the owner approves the Brand
// Constitution, and every share can be changed afterwards.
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
  {
    id: "nri-techie",
    label: "The NRI Techie",
    description: "50% AI, agents and automation; 50% NRI life, Singapore and living abroad.",
    pillars: [
      {
        name: "AI, agents and automation",
        slug: "ai",
        description: "Teaching ordinary Indians to understand, use and build with AI.",
        share: 50,
        children: [
          { name: "AI tools", slug: "ai-tools", share: 10 },
          { name: "AI agents", slug: "ai-agents", share: 15 },
          { name: "AI automation and workflows", slug: "ai-automation", share: 10 },
          { name: "AI education and tutorials", slug: "ai-education", share: 10 },
          { name: "AI news and future of work", slug: "ai-news", share: 5 },
        ],
      },
      {
        name: "NRI life and Singapore",
        slug: "nri",
        description: "Practical, trustworthy knowledge about living and working abroad.",
        share: 50,
        children: [
          { name: "Singapore lifestyle and cost of living", slug: "sg-lifestyle", share: 15 },
          { name: "NRI experiences and challenges", slug: "nri-experiences", share: 10 },
          { name: "Singapore versus India", slug: "sg-vs-india", share: 10 },
          { name: "Careers and opportunities", slug: "careers", share: 10 },
          { name: "Practical NRI guides", slug: "nri-guides", share: 5 },
        ],
      },
    ],
  },
];

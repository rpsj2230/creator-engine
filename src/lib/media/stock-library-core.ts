// The subjects of the stock photographs kept in the Media library, and how
// each one is labelled there. Chosen from the brand's topics: AI and work,
// NRI life, Singapore and India, money, family, travel and careers. Pure.

import type { StockPhoto } from "./stock";

export const STOCK_TAG = "stock-photo";
export const stockIdTag = (photoId: string) => `stock:${photoId}`;

export type StockSubject = { slug: string; query: string; label: string; topic: string };

export const STOCK_LIBRARY_SUBJECTS: StockSubject[] = [
  { slug: "laptop-office", query: "laptop office", label: "Working at a laptop in an office", topic: "ai-and-work" },
  { slug: "working-laptop", query: "working laptop", label: "Someone working on a laptop", topic: "ai-and-work" },
  { slug: "desk", query: "desk", label: "A work desk", topic: "ai-and-work" },
  { slug: "technology", query: "technology", label: "Technology and devices", topic: "ai-and-work" },
  { slug: "meeting", query: "meeting", label: "A work meeting", topic: "careers" },
  { slug: "business-people", query: "business people", label: "Professionals at work", topic: "careers" },
  { slug: "notebook", query: "notebook", label: "Notebook and planning", topic: "productivity" },
  { slug: "coffee", query: "coffee cup", label: "Coffee at work", topic: "productivity" },
  { slug: "smartphone", query: "smartphone", label: "A smartphone in use", topic: "ai-and-work" },
  { slug: "money", query: "money", label: "Money and savings", topic: "money" },
  { slug: "family", query: "family", label: "Family together", topic: "nri-life" },
  { slug: "city-skyline", query: "city skyline", label: "A city skyline", topic: "singapore" },
  { slug: "singapore", query: "singapore", label: "Singapore", topic: "singapore" },
  { slug: "india", query: "india", label: "India", topic: "india" },
  { slug: "airport", query: "airport", label: "Airport and flights", topic: "nri-life" },
  { slug: "travel", query: "travel", label: "Travel", topic: "nri-life" },
  { slug: "food", query: "food", label: "Food", topic: "lifestyle" },
  { slug: "students", query: "students", label: "Students learning", topic: "careers" },
];

const LICENCE: Record<StockPhoto["source"], string> = {
  pexels: "Pexels licence: free to use, no credit required",
  pixabay: "Pixabay content licence: free to use, no credit required",
  openverse: "public domain (CC0 or public-domain mark), found through Openverse",
  wikimedia: "public domain or CC0, from Wikimedia Commons",
};

// The title, description and tags a stock photograph is kept with, so the
// app can match it to a post's scenes and the owner can tell what it is.
export function stockPhotoMeta(subject: StockSubject, photo: StockPhoto): { title: string; description: string; tags: string[] } {
  const words = subject.query.split(/\s+/).filter(Boolean);
  return {
    title: `${subject.label} (stock photo)`.slice(0, 190),
    description: `${subject.label}. Free stock photograph for scene pictures. ${photo.credit}. Licence: ${LICENCE[photo.source]}.`.slice(0, 900),
    tags: [STOCK_TAG, stockIdTag(photo.id), photo.source, subject.topic, ...words].slice(0, 12),
  };
}

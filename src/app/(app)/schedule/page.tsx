import { redirect } from "next/navigation";

// Schedule used to be a second calendar of the same posts as the Posts page.
// The two are one page now; old links and bookmarks land there.
export default async function SchedulePage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const { month } = await searchParams;
  redirect(/^\d{4}-\d{2}$/.test(month ?? "") ? `/content?month=${month}` : "/content");
}

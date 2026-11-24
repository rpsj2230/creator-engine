import { redirect } from "next/navigation";

// The channel covers live inside the Brand Kit now; this is their old address.
export default async function CoversMoved({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const query = new URLSearchParams(Object.entries(params).flatMap(([key, value]) => (typeof value === "string" ? [[key, value]] : []))).toString();
  redirect(`/brain/kit/covers${query ? `?${query}` : ""}`);
}

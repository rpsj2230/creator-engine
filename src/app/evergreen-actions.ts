"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getActiveBrand, getUser } from "@/lib/brand";
import { adminConfigured } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

const PATH = "/brain/evergreen";
const go = (kind: "notice" | "error", message: string): never => redirect(`${PATH}?${kind}=${encodeURIComponent(message)}`);

// Writes one more evergreen post now (the scheduled job does this twice a week).
export async function writeEvergreenNow() {
  const brand = await getActiveBrand();
  if (brand.role !== "owner") go("error", "Only the brand owner can do this.");
  if (!adminConfigured()) go("error", "The server is missing SUPABASE_SECRET_KEY, so AI work cannot run yet.");
  const user = await getUser();
  const { topUpEvergreen } = await import("@/lib/content/evergreen-run");
  const result = await topUpEvergreen(brand.id, user.id, { max: 1 });
  revalidatePath(PATH);
  if (result.written.length > 0) go("notice", `Added “${result.written[0]}” to your evergreen bank.`);
  go("error", result.stopped ?? "Nothing was added: every pillar already has its reserve, or the draft did not pass review. Try again later.");
}

// Removes an unused post from the bank.
export async function deleteEvergreen(formData: FormData) {
  const brand = await getActiveBrand();
  if (brand.role !== "owner") go("error", "Only the brand owner can remove posts.");
  const supabase = await createClient();
  const { error } = await supabase.from("evergreen_posts").delete().eq("id", String(formData.get("id"))).eq("brand_id", brand.id).is("used_content_id", null);
  if (error) go("error", error.message);
  revalidatePath(PATH);
  go("notice", "Removed from the bank.");
}

import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { noteCpu } from "@/lib/cpu-guard";
import type { Brand, MemberRole } from "@/lib/types";

export const ACTIVE_BRAND_COOKIE = "active_brand";

// The signed-in person: their id and email, read from the verified sign-in
// token (checked against the project's signing keys, no call to the sign-in
// service). Once per request. Every page and button passes here, so the
// request's computing time is counted for the CPU guard (cpu-guard.ts).
export type AppUser = { id: string; email: string | null };
export const getUser = cache(async (): Promise<AppUser> => {
  noteCpu();
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const claims = data?.claims;
  if (!claims?.sub) redirect("/login");
  return { id: claims.sub, email: typeof claims.email === "string" && claims.email ? claims.email : null };
});

export const getBrands = cache(async (): Promise<(Brand & { role: MemberRole })[]> => {
  const user = await getUser();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("brand_members")
    .select("role, brands(id, name, slug, description, timezone, languages, primary_language, publishing_paused)")
    .eq("user_id", user.id);
  if (error) throw new Error(`Could not load brands: ${error.message}`);
  return (data ?? [])
    .map((row) => {
      const brand = (Array.isArray(row.brands) ? row.brands[0] : row.brands) as Brand | null;
      return brand ? { ...brand, role: row.role as MemberRole } : null;
    })
    .filter((b): b is Brand & { role: MemberRole } => b !== null)
    .sort((a, b) => a.name.localeCompare(b.name));
});

// The brand every screen works on. Chosen by cookie, validated against
// membership so a stale or forged cookie can never select another brand.
export const getActiveBrand = cache(async () => {
  const brands = await getBrands();
  if (brands.length === 0) redirect("/brands/new");
  const chosen = (await cookies()).get(ACTIVE_BRAND_COOKIE)?.value;
  return brands.find((b) => b.id === chosen) ?? brands[0];
});

export function canEdit(role: MemberRole) {
  return role === "owner" || role === "editor";
}

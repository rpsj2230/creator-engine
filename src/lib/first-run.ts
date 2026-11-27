import "server-only";
import { adminConfigured, createAdminClient } from "@/lib/supabase/admin";

// True while no account exists yet. The first person to sign up becomes the
// owner; after that, sign-up through the app is closed.
export async function signUpOpen(): Promise<boolean> {
  if (!adminConfigured()) return false;
  const admin = createAdminClient();
  const { count, error } = await admin.from("profiles").select("id", { count: "exact", head: true });
  // If the check itself fails, stay closed rather than let a stranger in.
  if (error) return false;
  return (count ?? 0) === 0;
}

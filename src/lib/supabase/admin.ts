import "server-only";
import { createClient } from "@supabase/supabase-js";

export class NotConfiguredError extends Error {}

// Service-role client for server-only work: reading provider keys from the
// vault and writing the AI call ledger. Never import this from client code.
export function createAdminClient() {
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!key) {
    throw new NotConfiguredError(
      "SUPABASE_SECRET_KEY is not set on the server. Add the Supabase secret key to the deployment's environment variables.",
    );
  }
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export function adminConfigured() {
  return Boolean(process.env.SUPABASE_SECRET_KEY);
}

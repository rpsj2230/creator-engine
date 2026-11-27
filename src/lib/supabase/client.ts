"use client";
import { createBrowserClient } from "@supabase/ssr";

// Browser Supabase client, used for direct-to-storage media uploads so large
// video files never pass through a server action body limit.
export function createClient() {
  return createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
  );
}

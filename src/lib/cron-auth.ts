import "server-only";
import type { NextRequest } from "next/server";

// Scheduled routes accept only Vercel's cron secret.
export function cronAuthorized(request: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  return !!secret && request.headers.get("authorization") === `Bearer ${secret}`;
}

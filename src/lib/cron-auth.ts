import "server-only";
import type { NextRequest } from "next/server";
import { noteCpu } from "./cpu-guard";

// Scheduled routes accept only Vercel's cron secret. Every machine route
// passes here, so its computing time is counted for the CPU guard.
export function cronAuthorized(request: NextRequest): boolean {
  noteCpu();
  const secret = process.env.CRON_SECRET;
  return !!secret && request.headers.get("authorization") === `Bearer ${secret}`;
}

import { NextResponse } from "next/server";
import { APP_MARKER } from "@/lib/app-url";

// Public, reveals nothing private: lets the app confirm that a web address
// really points at this deployment.
export function GET() {
  return NextResponse.json({ ok: true, app: APP_MARKER }, { headers: { "Cache-Control": "no-store" } });
}

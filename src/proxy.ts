import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextFetchEvent, type NextRequest } from "next/server";
import { isPublicPath, PUBLIC_HOME } from "@/lib/public-paths";
import { isMachinePath, machineRouteAllowed, usedPercent } from "@/lib/cpu-guard-core";
import { flushCpu, readGuardState } from "@/lib/cpu-meter";


// Refreshes the Supabase session cookie and sends signed-out visitors to
// the login page. Authorisation itself is enforced by row-level security.
export async function proxy(request: NextRequest, event: NextFetchEvent) {
  // The CPU guard (cpu-guard-core.ts): this instance's computing time is
  // counted once the answer is sent, and from 80% of Vercel's monthly
  // allowance the routes machines call are refused here, before any work.
  event.waitUntil(flushCpu().then(() => undefined, () => undefined));
  const path = request.nextUrl.pathname;
  if (isMachinePath(path)) {
    const state = await readGuardState().catch(() => null);
    if (state && !machineRouteAllowed(path, state.stage)) {
      return NextResponse.json(
        { paused: true, reason: `Vercel's monthly computing allowance is ${usedPercent(state)}% used: background work waits until the month resets.` },
        { status: 503, headers: { "Retry-After": "3600" } },
      );
    }
    // Machines have no session: nothing to refresh or redirect.
    return NextResponse.next({ request });
  }

  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll: (toSet) => {
          for (const { name, value } of toSet) request.cookies.set(name, value);
          response = NextResponse.next({ request });
          for (const { name, value, options } of toSet) {
            response.cookies.set(name, value, options);
          }
        },
      },
    },
  );

  // The signed sign-in token is checked here, on the server, against the
  // project's published signing keys (fetched once and kept), instead of
  // asking the sign-in service on every click. An expired token is renewed.
  const { data } = await supabase.auth.getClaims();
  const user = data?.claims?.sub ? data.claims : null;

  const isPublic = isPublicPath(path);

  // The app's own address shows the public home page to a signed-out visitor
  // (it stays at "/"), and the dashboard to someone signed in.
  if (!user && path === "/") {
    const url = request.nextUrl.clone();
    url.pathname = PUBLIC_HOME;
    return NextResponse.rewrite(url);
  }
  if (!user && !isPublic) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    return NextResponse.redirect(url);
  }
  if (user && path === "/login") {
    const url = request.nextUrl.clone();
    url.pathname = "/";
    url.search = "";
    return NextResponse.redirect(url);
  }
  return response;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|icon.png|apple-icon.png|logo-mask.png|manifest.webmanifest|sw.js|icons/|music/|samples/).*)",
  ],
};

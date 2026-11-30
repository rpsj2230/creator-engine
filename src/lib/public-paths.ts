// Paths the sign-in guard lets through without a session.
//
// "/api/cron", "/api/render" and "/api/batch" are called by machines that have no session:
// Vercel Cron and the GitHub Actions workers (content, video, publishing,
// evergreen). Every route under them checks the CRON_SECRET itself, so letting
// them past the guard does not make them open. Leaving one out sends the
// worker to the login page instead, and its job silently never runs.
//
// "/welcome", "/policy", "/privacy", "/terms" and "/data-deletion" are the
// pages anyone may read: what the app is, its privacy policy, its terms and how
// to have data deleted. Google's review of an app that connects to YouTube
// requires them to be public, and Meta asks for the data-deletion address. "/api/public" serves
// the brand's logo for those pages and nothing else.
//
// "/learn" holds the free course's build-along pages (steps, code, questions
// and a notebook to download), linked from each episode's YouTube
// description. An episode's page opens only once its video is published.
export const PUBLIC_PATHS = ["/login", "/auth", "/api/cron", "/api/render", "/api/batch", "/api/health", "/welcome", "/policy", "/privacy", "/terms", "/data-deletion", "/api/public", "/learn"];

// The address a signed-out visitor to the app's root is shown: the public
// home page, in place of the dashboard.
export const PUBLIC_HOME = "/welcome";

export function isPublicPath(path: string): boolean {
  return PUBLIC_PATHS.some((p) => path === p || path.startsWith(`${p}/`));
}

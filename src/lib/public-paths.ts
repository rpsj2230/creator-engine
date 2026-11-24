// Paths the sign-in guard lets through without a session.
//
// "/api/cron" and "/api/render" are called by machines that have no session:
// Vercel Cron and the GitHub Actions workers (content, video, publishing,
// evergreen). Every route under them checks the CRON_SECRET itself, so letting
// them past the guard does not make them open. Leaving one out sends the
// worker to the login page instead, and its job silently never runs.
export const PUBLIC_PATHS = ["/login", "/auth", "/api/cron", "/api/render", "/api/health"];

export function isPublicPath(path: string): boolean {
  return PUBLIC_PATHS.some((p) => path === p || path.startsWith(`${p}/`));
}

// What a test of a connected account found, in words. The test asks each
// service who the token belongs to and which permissions it carries; it never
// posts anything. Pure, so the wording is tested.

export type TestFinding = { ok: boolean; text: string };

// The permissions each kind of account needs for the app to publish.
export const NEEDED_SCOPES: Record<string, string[]> = {
  facebook: ["pages_show_list", "pages_manage_posts", "pages_read_engagement"],
  instagram: ["instagram_basic", "instagram_content_publish"],
  instagram_login: ["instagram_business_basic", "instagram_business_content_publish"],
  youtube: ["https://www.googleapis.com/auth/youtube.upload"],
  linkedin: ["w_member_social"],
};

export function scopeFinding(kind: keyof typeof NEEDED_SCOPES, granted: string[] | null): TestFinding {
  if (!granted) return { ok: true, text: "The service did not list the permissions; the account answered, so publishing is expected to work." };
  const missing = NEEDED_SCOPES[kind].filter((scope) => !granted.includes(scope));
  return missing.length === 0
    ? { ok: true, text: `Publishing permissions granted (${NEEDED_SCOPES[kind].map((s) => s.replace("https://www.googleapis.com/auth/", "")).join(", ")}).` }
    : { ok: false, text: `Missing permission${missing.length === 1 ? "" : "s"}: ${missing.join(", ")}. Add ${missing.length === 1 ? "it" : "them"} to the Meta app's use cases (or the provider's app settings), then press “Connect again”.` };
}

// One line for the owner from all findings: all good, or what to fix.
export function testSummary(label: string, findings: TestFinding[]): { ok: boolean; text: string } {
  const ok = findings.every((f) => f.ok);
  return { ok, text: `${label}: ${ok ? "connected and ready to publish." : "connected, but not ready."} ${findings.map((f) => f.text).join(" ")}`.trim() };
}

// The Instagram account a Facebook Page is linked to, from Meta's answer.
export function pageInstagram(json: unknown): { id: string; username: string | null } | null {
  const r = (json ?? {}) as { instagram_business_account?: { id?: unknown; username?: unknown }; connected_instagram_account?: { id?: unknown; username?: unknown } };
  const found = r.instagram_business_account?.id ? r.instagram_business_account : r.connected_instagram_account?.id ? r.connected_instagram_account : null;
  if (!found || typeof found.id !== "string" || !/^\d{5,25}$/.test(found.id)) return null;
  return { id: found.id, username: typeof found.username === "string" && found.username ? found.username : null };
}

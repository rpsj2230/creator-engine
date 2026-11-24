// What the app shows to people who are not signed in: its name, who runs it
// and how to reach them. Google asks for a public home page, a privacy policy
// and proof that the address belongs to the owner before an app that connects
// to YouTube may leave "Testing"; these values fill those pages. Pure.

export type PublicSite = {
  // The name shown on the public pages. It should match the app name entered
  // on Google's consent screen exactly.
  appName: string;
  // The person or business that runs this copy of the app.
  operator: string;
  // Where privacy questions go. Shown publicly, so it is only ever what the
  // owner typed in: never taken from a sign-in address.
  contactEmail: string;
  // The code from Google Search Console's "HTML tag" method.
  googleVerification: string;
};

export const EMPTY_PUBLIC_SITE: PublicSite = { appName: "", operator: "", contactEmail: "", googleVerification: "" };

// The day the privacy policy and terms were last changed.
export const POLICY_UPDATED = "24 November 2026";

export const cleanName = (value: unknown, max = 80): string => String(value ?? "").replace(/[<>\r\n\t]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

export function cleanEmail(value: unknown): string {
  const email = String(value ?? "").trim().toLowerCase();
  return /^[a-z0-9._%+-]{1,64}@[a-z0-9.-]{1,180}\.[a-z]{2,24}$/.test(email) ? email : "";
}

// Accepts the code alone, or the whole tag as Search Console shows it:
// <meta name="google-site-verification" content="CODE" />
export function cleanVerification(value: unknown): string {
  const text = String(value ?? "").trim();
  const inTag = /content\s*=\s*["']([A-Za-z0-9_-]{10,120})["']/.exec(text);
  if (inTag) return inTag[1];
  return /^[A-Za-z0-9_-]{10,120}$/.test(text) ? text : "";
}

export function parsePublicSite(raw: unknown): PublicSite {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return { appName: cleanName(r.appName), operator: cleanName(r.operator), contactEmail: cleanEmail(r.contactEmail), googleVerification: cleanVerification(r.googleVerification) };
}

// The name on the public pages: what the owner chose, or the brand's name
// with the product's.
export const publicAppName = (site: PublicSite, brandName: string | null | undefined): string => site.appName || (brandName ? `${cleanName(brandName, 50)} Creator Engine` : "Creator Engine");

export const operatorName = (site: PublicSite, brandName: string | null | undefined): string => site.operator || cleanName(brandName, 60) || "the owner of this app";

// What is still missing before Google's review of the app's name and logo can
// pass, as far as the app can tell.
export function publicSiteGaps(site: PublicSite): string[] {
  return [
    site.contactEmail ? "" : "a contact email for privacy questions",
    site.googleVerification ? "" : "the Google Search Console code that proves the address is yours",
  ].filter(Boolean);
}

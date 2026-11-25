// Collaborators: other accounts that share chosen posts, for example a friend
// who co-presents the NRI-life and Singapore posts. Each collaborator lists
// the accounts to add on each channel and the pillars whose posts they join.
// What each channel allows through its official API:
// - Instagram: up to 3 accounts (usernames) added to a feed image, carousel or
//   reel as a "Collab" post; each accepts the invite in Instagram.
// - Facebook: a Page invited to a video (Reels); one Page per invite, at most
//   10 invites a day per Page; the other Page accepts it.
// - YouTube: Collabs are added in YouTube Studio only (no API), so the channel
//   is named in the description with its @handle.
// - LinkedIn: no collaborator posts; the person is named in the text.
// Stored in audit_logs (latest row wins), so no migration is needed. Pure.

export const COLLABORATORS_ACTION = "brand.collaborators";
export const INSTAGRAM_COLLABORATORS_MAX = 3;
export const MAX_COLLABORATORS = 12;

export type Collaborator = {
  id: string;
  name: string;
  // "all": every post; otherwise only posts in these pillars (or their sub-pillars).
  scope: "all" | "pillars";
  pillarIds: string[];
  instagram: string;
  facebookPageId: string;
  youtube: string;
  linkedin: string;
  enabled: boolean;
};

const text = (value: unknown, max = 120) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "");

// "@name", "instagram.com/name/" or "name" -> "name" (letters, digits, "." and "_").
export function cleanInstagram(value: string): string {
  const raw = value.trim().replace(/^(https?:\/\/)?(www\.)?instagram\.com\//i, "").replace(/^@/, "").split(/[/?#]/)[0] ?? "";
  return /^[A-Za-z0-9._]{1,30}$/.test(raw) ? raw.toLowerCase() : "";
}

// A Page id ("1234567890"), or one read from a "profile.php?id=..." or
// "/people/Name/1234..." address. Facebook's collaborator invite takes the id.
export function cleanFacebookPage(value: string): string {
  const v = value.trim();
  if (/^\d{5,25}$/.test(v)) return v;
  const id = /[?&]id=(\d{5,25})/.exec(v) ?? /facebook\.com\/people\/[^/]+\/(\d{5,25})/i.exec(v);
  return id ? id[1] : "";
}

// "@handle", "youtube.com/@handle" or "handle" -> "@handle".
export function cleanYouTube(value: string): string {
  const raw = value.trim().replace(/^(https?:\/\/)?(www\.|m\.)?youtube\.com\//i, "").replace(/^@/, "").split(/[/?#]/)[0] ?? "";
  return /^[A-Za-z0-9._-]{3,30}$/.test(raw) ? `@${raw}` : "";
}

export function parseCollaborators(raw: unknown): Collaborator[] {
  const list = (raw as { collaborators?: unknown } | null)?.collaborators;
  if (!Array.isArray(list)) return [];
  const out: Collaborator[] = [];
  for (const item of list.slice(0, MAX_COLLABORATORS)) {
    const c = (item ?? {}) as Record<string, unknown>;
    const name = text(c.name, 80);
    if (!name) continue;
    const pillarIds = Array.isArray(c.pillarIds) ? c.pillarIds.filter((p): p is string => typeof p === "string" && /^[0-9a-f-]{36}$/i.test(p)) : [];
    out.push({
      id: typeof c.id === "string" && /^[\w-]{1,40}$/.test(c.id) ? c.id : `c${out.length + 1}`,
      name,
      scope: c.scope === "all" ? "all" : "pillars",
      pillarIds,
      instagram: cleanInstagram(text(c.instagram)),
      facebookPageId: cleanFacebookPage(text(c.facebookPageId)),
      youtube: cleanYouTube(text(c.youtube)),
      linkedin: text(c.linkedin, 80),
      enabled: c.enabled !== false,
    });
  }
  return out;
}

// The collaborators who join a post in this pillar (a sub-pillar counts as
// its parent too). A collaborator limited to pillars joins no post without one.
export function collaboratorsFor(list: Collaborator[], pillarId: string | null, parentId: string | null = null): Collaborator[] {
  return list.filter((c) => c.enabled && (c.scope === "all" || (pillarId !== null && (c.pillarIds.includes(pillarId) || (parentId !== null && c.pillarIds.includes(parentId))))));
}

// What each channel gets for a post's collaborators.
export function collaboratorPlan(list: Collaborator[]) {
  const instagram = [...new Set(list.map((c) => c.instagram).filter(Boolean))];
  return {
    instagram: instagram.slice(0, INSTAGRAM_COLLABORATORS_MAX),
    instagramLeftOut: instagram.slice(INSTAGRAM_COLLABORATORS_MAX),
    // Used when Instagram refuses a collab (for example a private account).
    instagramMention: instagram.length > 0 ? `With ${joinNames(instagram.map((u) => `@${u}`))}` : "",
    facebookPages: [...new Set(list.map((c) => c.facebookPageId).filter(Boolean))],
    // Named in the YouTube description, where an @handle links to the channel.
    youtubeLine: youtubeLine(list),
    // Named at the end of the LinkedIn text.
    linkedinLine: linkedinLine(list),
  };
}

function youtubeLine(list: Collaborator[]): string {
  const handles = [...new Set(list.map((c) => c.youtube).filter(Boolean))];
  return handles.length > 0 ? `With ${joinNames(handles)}` : "";
}

function linkedinLine(list: Collaborator[]): string {
  const names = [...new Set(list.filter((c) => c.linkedin).map((c) => c.linkedin))];
  return names.length > 0 ? `With ${joinNames(names)}` : "";
}

const joinNames = (names: string[]) => (names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

// Adds a "With ..." line to a caption or description, once.
export function withLine(body: string, line: string): string {
  if (!line || body.includes(line)) return body;
  return body.trim() ? `${body.trim()}\n\n${line}` : line;
}

// The collaborators as the owner typed them on the Settings form, one block
// of fields per row: name_<n>, scope_<n>, pillars_<n> (ticked), instagram_<n>,
// facebook_<n>, youtube_<n>, linkedin_<n>, enabled_<n>. Empty rows are skipped.
export function collaboratorsFromForm(form: { get(name: string): unknown; getAll(name: string): unknown[] }, rows: number): { list: Collaborator[]; problems: string[] } {
  const list: Collaborator[] = [];
  const problems: string[] = [];
  for (let n = 0; n < Math.min(rows, MAX_COLLABORATORS); n += 1) {
    const name = text(form.get(`name_${n}`), 80);
    const instagramRaw = text(form.get(`instagram_${n}`));
    const facebookRaw = text(form.get(`facebook_${n}`), 200);
    const youtubeRaw = text(form.get(`youtube_${n}`), 200);
    const linkedin = text(form.get(`linkedin_${n}`), 80);
    if (!name && !instagramRaw && !facebookRaw && !youtubeRaw && !linkedin) continue;
    const label = name || `Row ${n + 1}`;
    const instagram = cleanInstagram(instagramRaw);
    const facebookPageId = cleanFacebookPage(facebookRaw);
    const youtube = cleanYouTube(youtubeRaw);
    if (instagramRaw && !instagram) problems.push(`${label}: "${instagramRaw}" is not an Instagram username.`);
    if (facebookRaw && !facebookPageId) problems.push(`${label}: Facebook needs the Page ID (numbers), found on the Page under About → Page transparency.`);
    if (youtubeRaw && !youtube) problems.push(`${label}: "${youtubeRaw}" is not a YouTube @handle.`);
    const scope = form.get(`scope_${n}`) === "all" ? "all" : "pillars";
    const pillarIds = form.getAll(`pillars_${n}`).filter((p): p is string => typeof p === "string" && /^[0-9a-f-]{36}$/i.test(p));
    if (scope === "pillars" && pillarIds.length === 0) problems.push(`${label}: tick the pillars whose posts they join, or choose every post.`);
    list.push({ id: `c${n + 1}`, name: name || instagram || youtube || "Collaborator", scope, pillarIds, instagram, facebookPageId, youtube, linkedin, enabled: form.get(`enabled_${n}`) === "on" });
  }
  return { list, problems };
}

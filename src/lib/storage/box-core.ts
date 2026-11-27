// Pure Box helpers: no network, no server-only imports, so they can be unit tested.

export const BOX_AUTH_URL = "https://account.box.com/api/oauth2/authorize";
export const BOX_TOKEN_URL = "https://api.box.com/oauth2/token";
export const BOX_REVOKE_URL = "https://api.box.com/oauth2/revoke";
export const BOX_API = "https://api.box.com/2.0";
export const BOX_UPLOAD_API = "https://upload.box.com/api/2.0";
export const BOX_FOLDER_NAME = "Creator Engine Media";
export const BOX_ROOT_FOLDER = "0";
// Box requires chunked (session) uploads from this size; smaller files use one request.
export const BOX_CHUNK_THRESHOLD = 20 * 1024 * 1024;

export function buildBoxAuthUrl(args: { clientId: string; redirectUri: string; state: string }): string {
  const params = new URLSearchParams({
    response_type: "code",
    client_id: args.clientId,
    redirect_uri: args.redirectUri,
    state: args.state,
  });
  return `${BOX_AUTH_URL}?${params.toString()}`;
}

// Box ids are numeric strings. Anything else is refused before it reaches a URL.
export function isSafeBoxId(id: string): boolean {
  return /^[0-9]{1,20}$/.test(id);
}

export function uploadModeFor(size: number): "small" | "chunked" {
  return size >= BOX_CHUNK_THRESHOLD ? "chunked" : "small";
}

export function digestHeader(base64Sha1: string): string {
  return `sha=${base64Sha1}`;
}

export function contentRange(start: number, endInclusive: number, total: number): string {
  return `bytes ${start}-${endInclusive}/${total}`;
}

export function basename(key: string): string {
  return key.split("/").pop() ?? key;
}

export type BoxFileMeta = { id: string; name: string; parent?: { id: string } | null; trashed?: boolean };

// A Box file counts as ours only if it has the expected name, sits in the app's
// folder, and is not in the trash.
export function boxMetadataMatches(meta: BoxFileMeta, folderId: string, expectedName: string): boolean {
  return meta.name === expectedName && meta.parent?.id === folderId && meta.trashed !== true;
}

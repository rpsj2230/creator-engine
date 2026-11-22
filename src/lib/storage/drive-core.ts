// Pure Google Drive helpers: no network, no server-only imports, so they can be
// unit tested directly.

export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file"; // only files this app creates
export const DRIVE_API = "https://www.googleapis.com/drive/v3";
export const DRIVE_UPLOAD_API = "https://www.googleapis.com/upload/drive/v3";
export const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
export const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
export const GOOGLE_REVOKE_URL = "https://oauth2.googleapis.com/revoke";
export const DRIVE_FOLDER_NAME = "Creator Engine Media";

export function buildAuthUrl(args: { clientId: string; redirectUri: string; state: string }): string {
  const params = new URLSearchParams({
    client_id: args.clientId,
    redirect_uri: args.redirectUri,
    response_type: "code",
    scope: DRIVE_SCOPE,
    access_type: "offline", // needed to receive a refresh token
    prompt: "consent",
    state: args.state,
  });
  return `${GOOGLE_AUTH_URL}?${params.toString()}`;
}

// Drive file ids are URL-safe tokens. Anything else is refused before it can
// be placed in a request path.
export function isSafeDriveId(id: string): boolean {
  return /^[A-Za-z0-9_-]{10,128}$/.test(id);
}

export type DriveFileMeta = { id: string; name: string; parents?: string[]; trashed?: boolean; mimeType?: string };

// A file counts as ours only if it has the expected name, sits in the app's
// folder, and is not in the trash.
export function metadataMatches(meta: DriveFileMeta, folderId: string, expectedName: string): boolean {
  return meta.name === expectedName && (meta.parents ?? []).includes(folderId) && meta.trashed !== true;
}

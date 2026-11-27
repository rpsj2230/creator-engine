import "server-only";
import {
  DRIVE_API,
  DRIVE_FOLDER_NAME,
  DRIVE_UPLOAD_API,
  GOOGLE_REVOKE_URL,
  GOOGLE_TOKEN_URL,
  isSafeDriveId,
  type DriveFileMeta,
} from "./drive-core";

export function googleOAuthConfig(): { clientId: string; clientSecret: string } {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw new Error("Google Drive is not set up on the server yet: GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are missing.");
  }
  return { clientId, clientSecret };
}

// One place for every Google call: bounded in time for metadata, untimed for
// file downloads, and never echoing credentials into errors.
async function call(url: string, init: RequestInit, timeoutMs?: number): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(url, {
      ...init,
      cache: "no-store",
      ...(timeoutMs ? { signal: AbortSignal.timeout(timeoutMs) } : {}),
    });
  } catch {
    throw new Error("Could not reach Google. Try again in a moment.");
  }
  if (!res.ok) {
    const body = (await res.text().catch(() => "")).slice(0, 200);
    throw new Error(`Google returned HTTP ${res.status}${body ? `: ${body}` : ""}`);
  }
  return res;
}

export async function exchangeCode(code: string, redirectUri: string): Promise<string> {
  const { clientId, clientSecret } = googleOAuthConfig();
  const res = await call(
    GOOGLE_TOKEN_URL,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ code, client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri, grant_type: "authorization_code" }),
    },
    20_000,
  );
  const data = (await res.json()) as { refresh_token?: string };
  if (!data.refresh_token) {
    throw new Error("Google did not return a long-lived connection. Remove the app's access in your Google account and connect again.");
  }
  return data.refresh_token;
}

export async function accessTokenFor(refreshToken: string): Promise<string> {
  const { clientId, clientSecret } = googleOAuthConfig();
  const res = await call(
    GOOGLE_TOKEN_URL,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ refresh_token: refreshToken, client_id: clientId, client_secret: clientSecret, grant_type: "refresh_token" }),
    },
    20_000,
  );
  const data = (await res.json()) as { access_token?: string };
  if (!data.access_token) throw new Error("Google did not return an access token.");
  return data.access_token;
}

// Removes the app's access. Best effort: a failure here must not block removal.
export async function revokeToken(refreshToken: string): Promise<void> {
  await fetch(`${GOOGLE_REVOKE_URL}?token=${encodeURIComponent(refreshToken)}`, { method: "POST", cache: "no-store" }).catch(() => {});
}

export async function createFolder(token: string): Promise<string> {
  const res = await call(
    `${DRIVE_API}/files?fields=id`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ name: DRIVE_FOLDER_NAME, mimeType: "application/vnd.google-apps.folder" }),
    },
    20_000,
  );
  const data = (await res.json()) as { id?: string };
  if (!data.id || !isSafeDriveId(data.id)) throw new Error("Google did not return a folder.");
  return data.id;
}

// Starts a resumable upload and returns the session address. The browser sends
// the file bytes straight to that address, so large videos never pass through
// the app's server.
export async function startUpload(token: string, folderId: string, name: string, mime: string, size: number): Promise<string> {
  const res = await call(
    `${DRIVE_UPLOAD_API}/files?uploadType=resumable&fields=id,name,parents`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json; charset=UTF-8",
        "X-Upload-Content-Type": mime,
        "X-Upload-Content-Length": String(size),
      },
      body: JSON.stringify({ name, parents: [folderId], mimeType: mime }),
    },
    20_000,
  );
  const location = res.headers.get("location");
  if (!location) throw new Error("Google did not return an upload address.");
  return location;
}

export async function fileMeta(token: string, fileId: string): Promise<DriveFileMeta> {
  if (!isSafeDriveId(fileId)) throw new Error("Invalid Drive file id.");
  const res = await call(
    `${DRIVE_API}/files/${fileId}?fields=id,name,parents,trashed,mimeType`,
    { headers: { Authorization: `Bearer ${token}` } },
    20_000,
  );
  return (await res.json()) as DriveFileMeta;
}

export async function folderCheck(token: string, folderId: string): Promise<void> {
  const meta = await fileMeta(token, folderId);
  if (meta.trashed || meta.mimeType !== "application/vnd.google-apps.folder") {
    throw new Error("The app's Google Drive folder is missing. Remove this connection and connect again.");
  }
}

export async function deleteFile(token: string, fileId: string): Promise<void> {
  if (!isSafeDriveId(fileId)) return;
  const res = await fetch(`${DRIVE_API}/files/${fileId}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
  });
  if (!res.ok && res.status !== 404) throw new Error(`Google could not delete the file (HTTP ${res.status}).`);
}

// Streams a file's bytes. No timeout here: a long video must be allowed to finish.
export async function downloadFile(token: string, fileId: string): Promise<Response> {
  if (!isSafeDriveId(fileId)) throw new Error("Invalid Drive file id.");
  return call(`${DRIVE_API}/files/${fileId}?alt=media`, { headers: { Authorization: `Bearer ${token}` } });
}

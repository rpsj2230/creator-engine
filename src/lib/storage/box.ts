import "server-only";
import { BOX_API, BOX_FOLDER_NAME, BOX_REVOKE_URL, BOX_ROOT_FOLDER, BOX_TOKEN_URL, isSafeBoxId, type BoxFileMeta } from "./box-core";

export function boxOAuthConfig(): { clientId: string; clientSecret: string } {
  const clientId = process.env.BOX_CLIENT_ID;
  const clientSecret = process.env.BOX_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw new Error("Box is not set up on the server yet: BOX_CLIENT_ID and BOX_CLIENT_SECRET are missing.");
  }
  return { clientId, clientSecret };
}

export type BoxTokens = { accessToken: string; refreshToken: string };

async function call(url: string, init: RequestInit, timeoutMs?: number): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, cache: "no-store", ...(timeoutMs ? { signal: AbortSignal.timeout(timeoutMs) } : {}) });
  } catch {
    throw new Error("Could not reach Box. Try again in a moment.");
  }
  if (!res.ok) {
    const body = (await res.text().catch(() => "")).slice(0, 200);
    throw new Error(`Box returned HTTP ${res.status}${body ? `: ${body}` : ""}`);
  }
  return res;
}

async function tokenRequest(params: Record<string, string>): Promise<BoxTokens> {
  const { clientId, clientSecret } = boxOAuthConfig();
  const res = await call(
    BOX_TOKEN_URL,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, ...params }),
    },
    20_000,
  );
  const data = (await res.json()) as { access_token?: string; refresh_token?: string };
  if (!data.access_token || !data.refresh_token) throw new Error("Box did not return a usable connection.");
  return { accessToken: data.access_token, refreshToken: data.refresh_token };
}

export function exchangeBoxCode(code: string): Promise<BoxTokens> {
  return tokenRequest({ grant_type: "authorization_code", code });
}

// Box refresh tokens are single use: the returned refresh token replaces the one
// sent. The caller must save it before using the access token for anything else.
export function refreshBox(refreshToken: string): Promise<BoxTokens> {
  return tokenRequest({ grant_type: "refresh_token", refresh_token: refreshToken });
}

export async function revokeBox(refreshToken: string): Promise<void> {
  const { clientId, clientSecret } = boxOAuthConfig();
  await fetch(BOX_REVOKE_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, token: refreshToken }),
    cache: "no-store",
  }).catch(() => {});
}

// Creates the app's folder in the root, or reuses it if it already exists.
export async function createBoxFolder(accessToken: string): Promise<string> {
  let res: Response;
  try {
    res = await fetch(`${BOX_API}/folders`, {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ name: BOX_FOLDER_NAME, parent: { id: BOX_ROOT_FOLDER } }),
      cache: "no-store",
    });
  } catch {
    throw new Error("Could not reach Box. Try again in a moment.");
  }
  if (res.status === 409) {
    const body = (await res.json().catch(() => null)) as { context_info?: { conflicts?: { id?: string } | { id?: string }[] } } | null;
    const conflicts = body?.context_info?.conflicts;
    const id = Array.isArray(conflicts) ? conflicts[0]?.id : conflicts?.id;
    if (id && isSafeBoxId(id)) return id;
    throw new Error("Box already has a folder with this name that the app cannot use.");
  }
  if (!res.ok) throw new Error(`Box could not create the folder (HTTP ${res.status}).`);
  const data = (await res.json()) as { id?: string };
  if (!data.id || !isSafeBoxId(data.id)) throw new Error("Box did not return a folder.");
  return data.id;
}

export async function boxFolderCheck(accessToken: string, folderId: string): Promise<void> {
  if (!isSafeBoxId(folderId)) throw new Error("The stored Box folder id is invalid.");
  const res = await call(`${BOX_API}/folders/${folderId}?fields=id,type,trashed`, { headers: { Authorization: `Bearer ${accessToken}` } }, 20_000);
  const data = (await res.json()) as { type?: string; trashed?: boolean };
  if (data.type !== "folder" || data.trashed) {
    throw new Error("The app's Box folder is missing. Remove this connection and connect again.");
  }
}

export async function boxFileMeta(accessToken: string, fileId: string): Promise<BoxFileMeta> {
  if (!isSafeBoxId(fileId)) throw new Error("Invalid Box file id.");
  const res = await call(`${BOX_API}/files/${fileId}?fields=id,name,parent,trashed`, { headers: { Authorization: `Bearer ${accessToken}` } }, 20_000);
  return (await res.json()) as BoxFileMeta;
}

export async function deleteBoxFile(accessToken: string, fileId: string): Promise<void> {
  if (!isSafeBoxId(fileId)) return;
  const res = await fetch(`${BOX_API}/files/${fileId}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: "no-store",
  });
  if (!res.ok && res.status !== 404) throw new Error(`Box could not delete the file (HTTP ${res.status}).`);
}

// Streams a file's bytes. No timeout: a long video must be allowed to finish.
export async function downloadBoxFile(accessToken: string, fileId: string): Promise<Response> {
  if (!isSafeBoxId(fileId)) throw new Error("Invalid Box file id.");
  return call(`${BOX_API}/files/${fileId}/content`, { headers: { Authorization: `Bearer ${accessToken}` } });
}

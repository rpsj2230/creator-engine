// Browser-side Box uploads. Small files use one request; larger files use a
// Box upload session, sent in parts, then committed with a whole-file digest.
// The access token is short-lived (about an hour) and belongs to this brand's
// Box connection only.
import { createSHA1 } from "hash-wasm";
import { BOX_UPLOAD_API, contentRange, digestHeader } from "./box-core";

export type BoxUploadPlan = {
  accessToken: string;
  folderId: string;
  name: string;
  size: number;
  uploadMode: "small" | "chunked";
};

const PART_ATTEMPTS = 3;

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

async function sha1Base64(data: Uint8Array): Promise<string> {
  const hasher = await createSHA1();
  hasher.init();
  hasher.update(data);
  return toBase64(hasher.digest("binary") as Uint8Array);
}

async function uploadPart(url: string, token: string, bytes: Uint8Array, start: number, endInclusive: number, total: number) {
  const digest = await sha1Base64(bytes);
  let lastError: unknown = null;
  for (let attempt = 1; attempt <= PART_ATTEMPTS; attempt += 1) {
    try {
      const res = await fetch(url, {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/octet-stream",
          Digest: digestHeader(digest),
          "Content-Range": contentRange(start, endInclusive, total),
        },
        body: new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer]),
      });
      if (!res.ok) throw new Error(`Box refused a part (HTTP ${res.status}).`);
      const json = (await res.json()) as { part?: { part_id: string; offset: number; size: number; sha1: string } };
      if (!json.part) throw new Error("Box did not confirm a part.");
      return json.part;
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
    }
  }
  throw lastError instanceof Error ? lastError : new Error("A part of the Box upload failed.");
}

async function commit(url: string, token: string, parts: unknown[], fileDigest: string): Promise<string> {
  const res = await fetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Digest: digestHeader(fileDigest) },
    body: JSON.stringify({ parts }),
  });
  if (res.status === 202) {
    // Box is still assembling the file: poll the location it returned.
    const location = res.headers.get("location");
    if (!location) throw new Error("Box did not say where the finished file is.");
    for (let i = 0; i < 30; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      const poll = await fetch(location, { headers: { Authorization: `Bearer ${token}` } });
      if (poll.status === 202) continue;
      if (!poll.ok) throw new Error(`Box could not finish the upload (HTTP ${poll.status}).`);
      const done = (await poll.json()) as { entries?: { id: string }[] };
      const id = done.entries?.[0]?.id;
      if (id) return id;
    }
    throw new Error("Box took too long to finish the upload.");
  }
  if (!res.ok) throw new Error(`Box could not finish the upload (HTTP ${res.status}).`);
  const json = (await res.json()) as { entries?: { id: string }[] };
  const id = json.entries?.[0]?.id;
  if (!id) throw new Error("Box did not return the uploaded file.");
  return id;
}

export async function uploadToBox(plan: BoxUploadPlan, file: File, onProgress?: (fraction: number) => void): Promise<string> {
  const auth = { Authorization: `Bearer ${plan.accessToken}` };

  if (plan.uploadMode === "small") {
    const form = new FormData();
    form.append("attributes", JSON.stringify({ name: plan.name, parent: { id: plan.folderId } }));
    form.append("file", file, plan.name);
    const res = await fetch(`${BOX_UPLOAD_API}/files/content?fields=id`, { method: "POST", headers: auth, body: form });
    if (!res.ok) throw new Error(`Box refused the upload (HTTP ${res.status}).`);
    const json = (await res.json()) as { entries?: { id: string }[] };
    const id = json.entries?.[0]?.id;
    if (!id) throw new Error("Box did not return the uploaded file.");
    onProgress?.(1);
    return id;
  }

  const created = await fetch(`${BOX_UPLOAD_API}/files/upload_sessions`, {
    method: "POST",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify({ folder_id: plan.folderId, file_name: plan.name, file_size: plan.size }),
  });
  if (!created.ok) throw new Error(`Box could not start the upload (HTTP ${created.status}).`);
  const session = (await created.json()) as {
    id: string;
    part_size: number;
    session_endpoints?: { upload_part?: string; commit?: string };
  };
  const partUrl = session.session_endpoints?.upload_part ?? `${BOX_UPLOAD_API}/files/upload_sessions/${session.id}`;
  const commitUrl = session.session_endpoints?.commit ?? `${BOX_UPLOAD_API}/files/upload_sessions/${session.id}/commit`;

  try {
    const whole = await createSHA1();
    whole.init();
    const parts: unknown[] = [];
    for (let offset = 0; offset < plan.size; offset += session.part_size) {
      const end = Math.min(plan.size, offset + session.part_size);
      const bytes = new Uint8Array(await file.slice(offset, end).arrayBuffer());
      whole.update(bytes);
      const part = await uploadPart(partUrl, plan.accessToken, bytes, offset, end - 1, plan.size);
      parts.push({ part_id: part.part_id, offset: part.offset, size: part.size, sha1: part.sha1 });
      onProgress?.(end / plan.size);
    }
    const fileDigest = toBase64(whole.digest("binary") as Uint8Array);
    return await commit(commitUrl, plan.accessToken, parts, fileDigest);
  } catch (error) {
    // Free the session so nothing half-written is left behind.
    await fetch(`${BOX_UPLOAD_API}/files/upload_sessions/${session.id}`, { method: "DELETE", headers: auth }).catch(() => {});
    throw error;
  }
}

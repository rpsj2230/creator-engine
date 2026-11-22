import "server-only";
import { BOX_UPLOAD_API } from "./box-core";

// Server-side small Box upload for generated files (voiceover, short renders).
// These are well under Box's 20 MB session threshold.
export async function uploadSmallToBox(accessToken: string, folderId: string, name: string, mime: string, bytes: ArrayBuffer): Promise<string> {
  const form = new FormData();
  form.append("attributes", JSON.stringify({ name, parent: { id: folderId } }));
  form.append("file", new Blob([bytes], { type: mime }), name);
  const res = await fetch(`${BOX_UPLOAD_API}/files/content?fields=id`, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}` },
    body: form,
  });
  if (!res.ok) throw new Error(`Box refused the upload (HTTP ${res.status}).`);
  const json = (await res.json()) as { entries?: { id: string }[] };
  const id = json.entries?.[0]?.id;
  if (!id) throw new Error("Box did not return the uploaded file.");
  return id;
}

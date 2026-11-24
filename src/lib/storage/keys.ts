// Pure helpers for media storage: object keys and limits. No server-only
// imports, so they can be unit tested directly.

export const GB = 1024 ** 3;
export const MAX_DIRECT_UPLOAD_BYTES = 5 * GB; // single-request S3 PUT ceiling
export const MAX_SUPABASE_UPLOAD_BYTES = 500 * 1024 ** 2; // bucket limit from migration 0007
// Letters (Backblaze bucket names may have capitals, and the case matters),
// numbers and hyphens, as the database accepts them.
export const BUCKET_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9-]{1,61}[A-Za-z0-9]$/;

// A safe, short extension from the file name, falling back to the MIME type.
// Anything that could alter a path is removed.
export function safeExtension(name: string, mime: string): string {
  const fromName = name.includes(".") ? name.split(".").pop()! : "";
  const candidate = (fromName || mime.split("/")[1] || "bin").toLowerCase().replace(/[^a-z0-9]/g, "");
  return candidate.slice(0, 8) || "bin";
}

// Every object lives under its brand's folder, so storage policies and server
// checks can always tell whose file it is.
export function objectKey(brandId: string, name: string, mime: string, uuid: string): string {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(brandId)) {
    throw new Error("Invalid brand id");
  }
  if (!/^[0-9a-f-]{36}$/i.test(uuid)) throw new Error("Invalid object id");
  return `${brandId}/${uuid}.${safeExtension(name, mime)}`;
}

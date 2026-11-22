// Pure helpers for media storage: object keys, limits and configuration.
// Kept free of server-only imports so they can be unit tested directly.

export const MAX_DIRECT_UPLOAD_BYTES = 5 * 1024 ** 3; // single-request S3 PUT ceiling
export const MAX_SUPABASE_UPLOAD_BYTES = 500 * 1024 ** 2; // bucket limit set in migration 0007

export type S3Config = {
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
};

// Reads S3-compatible storage settings (Backblaze B2 or Cloudflare R2).
// Returns null when none are set, meaning Supabase Storage is used instead.
export function readS3Config(env: Record<string, string | undefined>): S3Config | null {
  const { S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY } = env;
  if (!S3_ENDPOINT || !S3_BUCKET || !S3_ACCESS_KEY_ID || !S3_SECRET_ACCESS_KEY) return null;
  if (!/^https:\/\//.test(S3_ENDPOINT)) throw new Error("S3_ENDPOINT must start with https://");
  return {
    endpoint: S3_ENDPOINT.replace(/\/+$/, ""),
    bucket: S3_BUCKET,
    accessKeyId: S3_ACCESS_KEY_ID,
    secretAccessKey: S3_SECRET_ACCESS_KEY,
    region: env.S3_REGION || "auto",
  };
}

// A safe, short extension taken from the file name, falling back to the MIME
// type. Anything that could alter a path is removed.
export function safeExtension(name: string, mime: string): string {
  const fromName = name.includes(".") ? name.split(".").pop()! : "";
  const candidate = (fromName || mime.split("/")[1] || "bin").toLowerCase().replace(/[^a-z0-9]/g, "");
  return candidate.slice(0, 8) || "bin";
}

// Every object lives under its brand's folder, so storage policies and
// server checks can always tell whose file it is.
export function objectKey(brandId: string, name: string, mime: string, uuid: string): string {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(brandId)) {
    throw new Error("Invalid brand id");
  }
  if (!/^[0-9a-f-]{36}$/i.test(uuid)) throw new Error("Invalid object id");
  return `${brandId}/${uuid}.${safeExtension(name, mime)}`;
}

export function uploadLimitFor(mode: "s3" | "supabase"): number {
  return mode === "s3" ? MAX_DIRECT_UPLOAD_BYTES : MAX_SUPABASE_UPLOAD_BYTES;
}

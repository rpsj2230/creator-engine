import "server-only";
import { DeleteObjectCommand, GetObjectCommand, ListBucketsCommand, ListObjectVersionsCommand, PutBucketCorsCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

export type S3Credentials = {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
};

const UPLOAD_TTL_SECONDS = 2 * 60 * 60; // generous, so large clips finish on slow connections
const READ_TTL_SECONDS = 60 * 60;

function clientFor(c: S3Credentials) {
  return new S3Client({
    endpoint: c.endpoint,
    region: c.region || "auto",
    forcePathStyle: true,
    credentials: { accessKeyId: c.accessKeyId, secretAccessKey: c.secretAccessKey },
  });
}

// The browser uploads straight to the bucket with this URL, so large files
// never pass through the app's server or its request-size limits.
export function presignUpload(c: S3Credentials, key: string, contentType: string): Promise<string> {
  return getSignedUrl(clientFor(c), new PutObjectCommand({ Bucket: c.bucket, Key: key, ContentType: contentType }), {
    expiresIn: UPLOAD_TTL_SECONDS,
  });
}

// Read links are signed for fixed 6-hour windows, so a file keeps the same
// link for hours and the browser is told it may keep the file for a day:
// watching a video again (or reopening a list of pictures) uses the copy
// already downloaded instead of downloading it from the storage again, which
// matters when the storage has a daily download cap (Backblaze B2's free
// tier). Each link stays valid at least READ_TTL_SECONDS after it is given.
const READ_WINDOW_SECONDS = 6 * 60 * 60;
export function presignRead(c: S3Credentials, key: string, now = Date.now()): Promise<string> {
  const windowStart = Math.floor(now / (READ_WINDOW_SECONDS * 1000)) * READ_WINDOW_SECONDS * 1000;
  return getSignedUrl(clientFor(c), new GetObjectCommand({ Bucket: c.bucket, Key: key, ResponseCacheControl: "private, max-age=86400" }), {
    expiresIn: READ_WINDOW_SECONDS + READ_TTL_SECONDS,
    signingDate: new Date(windowStart),
  });
}

export async function deleteObject(c: S3Credentials, key: string): Promise<void> {
  await clientFor(c).send(new DeleteObjectCommand({ Bucket: c.bucket, Key: key }));
}

// What the bucket holds under a folder, counting every stored version: the
// files in use (latest versions) and what is only hidden (a deleted file whose
// data is still kept, or an older version of a file written again). Hidden data
// still takes space on storage that keeps all versions, such as Backblaze B2.
export type VersionSummary = { current: { files: number; bytes: number }; hidden: { files: number; bytes: number }; hiddenKeys: string[]; truncated: boolean };
export async function versionSummary(c: S3Credentials, prefix: string, maxPages = 40): Promise<VersionSummary> {
  const client = clientFor(c);
  const out: VersionSummary = { current: { files: 0, bytes: 0 }, hidden: { files: 0, bytes: 0 }, hiddenKeys: [], truncated: false };
  let keyMarker: string | undefined;
  let versionMarker: string | undefined;
  for (let page = 0; page < maxPages; page++) {
    const res = await client.send(new ListObjectVersionsCommand({ Bucket: c.bucket, Prefix: prefix, KeyMarker: keyMarker, VersionIdMarker: versionMarker, MaxKeys: 1000 }));
    for (const v of res.Versions ?? []) {
      const bytes = Number(v.Size ?? 0);
      if (v.IsLatest) {
        out.current.files++;
        out.current.bytes += bytes;
      } else {
        out.hidden.files++;
        out.hidden.bytes += bytes;
        if (v.Key && out.hiddenKeys.length < 2000) out.hiddenKeys.push(v.Key);
      }
    }
    // A key whose latest entry is a delete marker: every stored version of it is hidden data.
    for (const m of res.DeleteMarkers ?? []) if (m.IsLatest && m.Key && out.hiddenKeys.length < 2000) out.hiddenKeys.push(m.Key);
    if (!res.IsTruncated) return out;
    keyMarker = res.NextKeyMarker;
    versionMarker = res.NextVersionIdMarker;
  }
  out.truncated = true;
  return out;
}

// Proves the credentials and bucket work: writes a tiny file under the brand's
// folder, then removes it.
export async function testConnection(c: S3Credentials, brandId: string): Promise<void> {
  const client = clientFor(c);
  const key = `${brandId}/.probe/${crypto.randomUUID()}.txt`;
  await client.send(new PutObjectCommand({ Bucket: c.bucket, Key: key, Body: "ok", ContentType: "text/plain" }));
  await client.send(new DeleteObjectCommand({ Bucket: c.bucket, Key: key }));
}

// Lets the app's own pages upload straight to the bucket: PUT and GET from
// the given addresses. Needs a key that may change bucket settings.
export async function setUploadCors(c: S3Credentials, origins: string[]): Promise<void> {
  await clientFor(c).send(
    new PutBucketCorsCommand({
      Bucket: c.bucket,
      CORSConfiguration: { CORSRules: [{ AllowedOrigins: origins, AllowedMethods: ["PUT", "GET", "HEAD"], AllowedHeaders: ["*"], ExposeHeaders: ["ETag"], MaxAgeSeconds: 3600 }] },
    }),
  );
}

// The bucket names a key may see at this endpoint, or null when the key may
// not list them. Used to tell the owner the exact name when one is not found.
export async function listBucketNames(c: S3Credentials): Promise<string[] | null> {
  try {
    const out = await clientFor(c).send(new ListBucketsCommand({}));
    return (out.Buckets ?? []).map((b) => b.Name ?? "").filter(Boolean).slice(0, 20);
  } catch {
    return null;
  }
}

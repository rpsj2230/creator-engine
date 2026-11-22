import "server-only";
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { readS3Config, type S3Config } from "./keys";

const UPLOAD_TTL_SECONDS = 2 * 60 * 60; // generous, so large clips finish on slow connections
const READ_TTL_SECONDS = 60 * 60;

function requireConfig(): S3Config {
  const cfg = readS3Config(process.env);
  if (!cfg) throw new Error("S3 storage is not configured.");
  return cfg;
}

function clientFor(cfg: S3Config) {
  return new S3Client({
    endpoint: cfg.endpoint,
    region: cfg.region,
    forcePathStyle: true,
    credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey },
  });
}

// The browser uploads straight to the bucket with this URL, so large video
// files never pass through the app's server or its request-size limits.
export async function presignUpload(key: string, contentType: string): Promise<string> {
  const cfg = requireConfig();
  return getSignedUrl(clientFor(cfg), new PutObjectCommand({ Bucket: cfg.bucket, Key: key, ContentType: contentType }), {
    expiresIn: UPLOAD_TTL_SECONDS,
  });
}

export async function presignRead(key: string): Promise<string> {
  const cfg = requireConfig();
  return getSignedUrl(clientFor(cfg), new GetObjectCommand({ Bucket: cfg.bucket, Key: key }), { expiresIn: READ_TTL_SECONDS });
}

export async function deleteObject(key: string): Promise<void> {
  const cfg = requireConfig();
  await clientFor(cfg).send(new DeleteObjectCommand({ Bucket: cfg.bucket, Key: key }));
}

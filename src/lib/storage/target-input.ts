// What the owner types to connect S3-compatible storage, made right before
// it is tried, and the storage service's refusals said in plain words. Pure.

export type TargetProvider = "cloudflare_r2" | "backblaze_b2" | "s3_compatible";
export type TargetInput = { provider: TargetProvider; endpoint: string; region: string; accessKeyId: string; secretAccessKey: string };

// Backblaze shows its endpoint as "s3.us-west-004.backblazeb2.com": the
// region is the middle part, and must match.
const B2_HOST = /^s3\.([a-z]{2}-[a-z]+-\d{3})\.backblazeb2\.com$/;

export function normalizeTarget(input: TargetInput): TargetInput {
  const raw = input.endpoint.trim().replace(/\s+/g, "");
  if (!raw) throw new Error("Enter the endpoint address.");
  let url: URL;
  try {
    url = new URL(/^[a-z]+:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    throw new Error("The endpoint is not a valid address. Copy it from your bucket's details.");
  }
  if (url.protocol !== "https:") throw new Error("The endpoint must use https://.");
  const host = url.host.toLowerCase();
  // No spaces or line breaks from copying.
  const accessKeyId = input.accessKeyId.replace(/\s+/g, "");
  const secretAccessKey = input.secretAccessKey.replace(/\s+/g, "");
  let region = input.region.trim().toLowerCase();

  if (input.provider === "backblaze_b2") {
    const match = B2_HOST.exec(host);
    if (!match) throw new Error("For Backblaze, the endpoint looks like s3.us-west-004.backblazeb2.com. Copy the “Endpoint” shown on your bucket (Buckets → your bucket).");
    region = match[1];
    if (/^K0/.test(accessKeyId) && /^00/.test(secretAccessKey)) {
      throw new Error("The two keys look swapped: the keyID (starting 00…) goes in “Access key ID”, the applicationKey (starting K0…) in “Secret access key”.");
    }
  } else if (input.provider === "cloudflare_r2") {
    region = "auto";
  }
  return { provider: input.provider, endpoint: `https://${host}`, region: region || "auto", accessKeyId, secretAccessKey };
}

// The storage service's own refusal, with what to change.
export function explainStorageError(provider: TargetProvider, message: string, accessKeyId = ""): string {
  const m = message || "unknown error";
  const b2 = provider === "backblaze_b2";
  if (/malformed access key/i.test(m)) {
    const key = accessKeyId.replace(/\s+/g, "");
    const what = key ? ` The Access key ID you entered has ${key.length} characters and starts with “${key.slice(0, 2)}”.` : "";
    return b2
      ? `Backblaze did not accept the Access key ID.${what} Backblaze refuses its Master Application Key and the account ID here (both are 12 characters). Use the keyID of a key you created under Application Keys → Add a New Application Key (with access to your bucket, Read and Write), copied from the box shown right after you create it; the applicationKey from the same box goes in “Secret access key”.`
      : `The service did not recognise the Access key ID.${what} Copy it again from the key you created.`;
  }
  if (/invalidaccesskeyid|access key id you provided does not exist/i.test(m)) return "The Access key ID does not exist on this service. Check that it is the key's ID, copied in full, and that the key was not deleted.";
  if (/signaturedoesnotmatch|signature/i.test(m)) return `The Secret access key does not match the key ID. Copy the ${b2 ? "applicationKey" : "secret"} again (it is shown only once when the key is created; if it is lost, create a new key).`;
  if (/authorizationheadermalformed|region/i.test(m)) return "The region does not match the endpoint. For Backblaze it is the middle of the endpoint, for example us-west-004.";
  if (/nosuchbucket|bucket.*(not exist|not found)/i.test(m)) {
    return b2
      ? "There is no bucket with that name at this endpoint. Enter the bucket name exactly as Backblaze shows it (capitals count), use the Endpoint shown on that same bucket, and check that the key was given access to that bucket."
      : "There is no bucket with that name at this endpoint. Check the bucket name and that the endpoint is the one shown on that bucket.";
  }
  if (/accessdenied|not entitled|unauthorized|forbidden/i.test(m)) return `The key may not write to this bucket. Give the key access to this bucket with Read and Write${b2 ? " (Application Keys → Add a New Application Key)" : ""}.`;
  if (/enotfound|getaddrinfo|econnrefused|fetch failed|network/i.test(m)) return "The endpoint could not be reached. Check the address for typing mistakes.";
  return m;
}

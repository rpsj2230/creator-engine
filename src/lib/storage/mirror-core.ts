// Two copies of each finished video (and a long video's teaser), one in each
// Backblaze account, so a post goes out from whichever account still has
// free downloads left today. The video maker uploads the very same file to
// both (an upload costs no downloads), with its MD5 and SHA-256 fingerprints;
// the app then checks each stored copy (its size and fingerprint, without
// downloading it) and keeps the second copy only when it is identical. Once
// the post has gone out on every channel the second copy is deleted. Pure.

export const MIRROR_TAG = "video-mirror";
export const mirrorOf = (assetId: string): string => `mirror-of:${assetId}`;
export const mirrorPost = (contentId: string): string => `mirror-post:${contentId}`;

// etag: the fingerprint the storage returned when the file was uploaded.
export type Fingerprint = { size: number; md5: string; sha256?: string; etag?: string };
export type StoredCheck = { size: number; etag: string } | null;

const hex32 = /^[0-9a-f]{32}$/;

// Whether a stored copy is exactly the file the video maker made: the same
// size and, where the storage reports the MD5 as the ETag (a file uploaded in
// one piece), the same MD5. With another kind of ETag only the size can be
// compared here (`exact` is then false).
export function matchesFile(stored: StoredCheck, file: Fingerprint): { ok: boolean; exact: boolean } {
  if (!stored || stored.size !== file.size || !(file.size > 0)) return { ok: false, exact: false };
  if (hex32.test(stored.etag)) return { ok: stored.etag === file.md5.toLowerCase(), exact: true };
  return { ok: true, exact: false };
}

// Whether two stored copies are identical: both exactly the size of the file
// the video maker made, and the storage gives both the same fingerprint (for
// the same bytes uploaded in one piece it is always the same). Where the
// storage's fingerprint is the MD5, it must also equal the file's own MD5.
export function copiesIdentical(main: StoredCheck, mirror: StoredCheck, file: Fingerprint): boolean {
  if (!main || !mirror || !(file.size > 0)) return false;
  if (main.size !== file.size || mirror.size !== file.size) return false;
  if (!main.etag || main.etag !== mirror.etag) return false;
  // Where the storage's fingerprint is the MD5, it must be this file's.
  if (hex32.test(main.etag) && STORAGE_ETAG_IS_MD5) return main.etag === file.md5.toLowerCase();
  return true;
}

// Whether the storage gives the MD5 as the fingerprint of a file uploaded in
// one piece: confirmed on the real Backblaze account (system check
// ?etagtest=1 on 29 Nov 2026: the ETag returned on upload equals the MD5).
// So both copies must carry exactly the MD5 of the file the video maker made.
export const STORAGE_ETAG_IS_MD5 = true;

// Whether the stored fingerprint proves the copy is the very file (MD5).
export const provenByMd5 = (stored: StoredCheck, file: Fingerprint): boolean => Boolean(stored && hex32.test(stored.etag) && stored.etag === file.md5.toLowerCase() && stored.size === file.size);

// The copy to read for a post going out: the one whose storage has the most
// free downloads left today (storage without a daily limit counts as having
// plenty). Ties keep the main copy.
export type CopyChoice = { assetId: string; targetId: string | null; left: number };
export function chooseCopy(copies: readonly CopyChoice[]): CopyChoice | null {
  if (copies.length === 0) return null;
  return copies.reduce((best, c) => (c.left > best.left ? c : best), copies[0]);
}

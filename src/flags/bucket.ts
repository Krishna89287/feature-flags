import { createHash } from 'node:crypto';

/**
 * Put a user in a bucket from 0 to 99, for one specific flag.
 *
 * Two properties matter, and both come from what goes into the hash.
 *
 * Sticky: the same user and flag always land in the same bucket, because the
 * bucket is derived rather than stored or drawn at random. A user who sees the new
 * checkout on Monday sees it on Tuesday. Random per request would flicker the
 * feature on and off in front of them, and would make any measurement meaningless.
 *
 * Independent across flags: the flag key is in the hash, so a user in bucket 3 for
 * one flag is somewhere unrelated for the next. Hashing the user alone would put
 * the same unlucky people in every single experiment at once, and they would spend
 * their life in whatever half-built features are being trialled. That correlation
 * is the classic bug here and it is invisible until someone asks why the same
 * customer keeps finding the rough edges.
 */
export function bucketFor(flagKey: string, userId: string): number {
  const digest = createHash('sha256').update(`${flagKey}:${userId}`).digest();
  // 2^32 divided by 100 leaves a remainder, so the last few buckets are very
  // slightly less likely. The bias is about one part in forty million, which is
  // far below the noise in any rollout this would ever decide.
  return digest.readUInt32BE(0) % 100;
}

/** Is this user inside a rollout of this size? */
export function isInRollout(flagKey: string, userId: string, percentage: number): boolean {
  if (percentage <= 0) return false;
  if (percentage >= 100) return true;
  return bucketFor(flagKey, userId) < percentage;
}

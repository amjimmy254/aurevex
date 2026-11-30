import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual
} from "node:crypto";

/**
 * Creates a cryptographically random seed for one round.
 * Keep this seed private until the round has settled.
 */
export function createRoundSeed(): string {
  return randomBytes(32).toString("hex");
}

/**
 * Creates the public SHA-256 commitment.
 * Publish this BEFORE accepting trades for the round.
 */
export function commitRoundSeed(seed: string): string {
  if (!/^[0-9a-f]{64}$/i.test(seed)) {
    throw new Error("Invalid round seed.");
  }

  return createHash("sha256")
    .update(seed, "utf8")
    .digest("hex");
}

/**
 * Derives a reproducible random value for a particular
 * round, asset and one-second movement index.
 */
export function deriveRoundRandom(
  seed: string,
  roundId: string,
  asset: string,
  tick: number
): number {
  if (!/^[0-9a-f]{64}$/i.test(seed)) {
    throw new Error("Invalid round seed.");
  }

  if (!roundId || !asset) {
    throw new Error("Round ID and asset are required.");
  }

  if (!Number.isSafeInteger(tick) || tick < 0) {
    throw new Error("Invalid round tick.");
  }

  const digest = createHmac("sha256", Buffer.from(seed, "hex"))
    .update(`${roundId}:${asset}:${tick}`, "utf8")
    .digest();

  return digest.readUInt32BE(0) / 0x100000000;
}

/**
 * Verifies that a revealed seed matches the commitment
 * published before the round began.
 */
export function verifyRoundSeed(
  seed: string,
  commitment: string
): boolean {
  if (
    !/^[0-9a-f]{64}$/i.test(seed) ||
    !/^[0-9a-f]{64}$/i.test(commitment)
  ) {
    return false;
  }

  const expected = Buffer.from(commitRoundSeed(seed), "hex");
  const supplied = Buffer.from(commitment, "hex");

  return timingSafeEqual(expected, supplied);
}

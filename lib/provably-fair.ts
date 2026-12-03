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
 * round, asset and movement index.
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

  const digest = createHmac(
    "sha256",
    Buffer.from(seed, "hex")
  )
    .update(`${roundId}:${asset}:${tick}`, "utf8")
    .digest();

  return digest.readUInt32BE(0) / 0x100000000;
}

/**
 * Generates one unbiased digit from 0 to 9.
 *
 * Each digit has exactly equal probability.
 * Rejection sampling removes the small modulo bias
 * that would otherwise occur when dividing 2^32 by 10.
 *
 * Movement indexes start at 1.
 */
export function deriveRoundDigit(
  seed: string,
  roundId: string,
  asset: string,
  movementIndex: number
): number {
  if (!/^[0-9a-f]{64}$/i.test(seed)) {
    throw new Error("Invalid round seed.");
  }

  if (!roundId || !asset) {
    throw new Error("Round ID and asset are required.");
  }

  if (
    !Number.isInteger(movementIndex) ||
    movementIndex < 1 ||
    movementIndex > 500
  ) {
    throw new Error("Invalid movement index.");
  }

  const limit =
    Math.floor(0x100000000 / 10) * 10;

  for (let attempt = 0; ; attempt++) {
    const digest = createHmac(
      "sha256",
      Buffer.from(seed, "hex")
    )
      .update(
        `${roundId}:${asset}:${movementIndex - 1}:${attempt}`,
        "utf8"
      )
      .digest();

    const value = digest.readUInt32BE(0);

    if (value < limit) {
      return value % 10;
    }
  }
}

/**
 * Derives the percentage distribution for digits 0–9
 * from reproducible round movements.
 *
 * These are observed percentages, not guaranteed
 * to be exactly 10% each in every finite round.
 */
export function deriveRoundDigitPercentages(
  seed: string,
  roundId: string,
  asset: string,
  movementCount = 500
) {
  if (
    !Number.isInteger(movementCount) ||
    movementCount < 1 ||
    movementCount > 500
  ) {
    throw new Error("Invalid movement count.");
  }

  const counts = Array(10).fill(0);

  for (let tick = 0; tick < movementCount; tick++) {
    const digit = deriveRoundDigit(
      seed,
      roundId,
      asset,
      tick + 1
    );

    counts[digit]++;
  }

  return counts.map((count, digit) => ({
    digit,
    count,
    percentage: Number(
      ((count / movementCount) * 100).toFixed(1)
    )
  }));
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

  const expected = Buffer.from(
    commitRoundSeed(seed),
    "hex"
  );

  const supplied = Buffer.from(
    commitment,
    "hex"
  );

  return timingSafeEqual(expected, supplied);
}

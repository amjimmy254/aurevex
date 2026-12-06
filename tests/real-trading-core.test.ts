import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

import {
  createRoundSeed,
  commitRoundSeed,
  deriveRoundDigit,
  deriveRoundDigitPercentages,
  deriveRoundRandom,
  verifyRoundSeed
} from "../lib/provably-fair.ts";
import {
  decryptRoundSeed,
  encryptRoundSeed
} from "../lib/round-seed-vault.ts";
import {
  getAnimationTickCount,
  getRoundMovementCount,
  getTimedTradeMovementIndexes,
  getTradeSettlementBoundary,
  getDueTradeSettlementCount,
  getTradeSettlementAnimationTickIndex
} from "../lib/market-animation.ts";

const SEED = "0123456789abcdef".repeat(4);
const ROUND_ID = "11111111-1111-4111-8111-111111111111";
const EPOCH = "2026-12-01T00:00:00.000Z";

test("round seeds are 256-bit hexadecimal values", () => {
  const first = createRoundSeed();
  const second = createRoundSeed();

  assert.match(first, /^[0-9a-f]{64}$/);
  assert.match(second, /^[0-9a-f]{64}$/);
  assert.notEqual(first, second);
});

test("round commitment is SHA-256 of the private seed", () => {
  const commitment = commitRoundSeed(SEED);

  assert.equal(
    commitment,
    createHash("sha256").update(SEED, "utf8").digest("hex")
  );
  assert.equal(commitRoundSeed(SEED), commitment);
  assert.equal(verifyRoundSeed(SEED, commitment), true);
  assert.equal(verifyRoundSeed("f".repeat(64), commitment), false);
  assert.equal(verifyRoundSeed(SEED, "not-a-commitment"), false);
});

test("invalid seeds, round identifiers and movement indexes are rejected", () => {
  assert.throws(() => commitRoundSeed("short"));
  assert.throws(() => deriveRoundDigit("bad", ROUND_ID, "EUR/USD", 1));
  assert.throws(() => deriveRoundDigit(SEED, "", "EUR/USD", 1));
  for (const index of [0, -1, 1.5, 501, Number.NaN]) {
    assert.throws(() => deriveRoundDigit(SEED, ROUND_ID, "EUR/USD", index));
  }
  assert.throws(() => deriveRoundRandom(SEED, ROUND_ID, "EUR/USD", -1));
});

test("round digits are reproducible and always between zero and nine", () => {
  for (let index = 1; index <= 500; index++) {
    const digit = deriveRoundDigit(SEED, ROUND_ID, "EUR/USD", index);
    assert.ok(Number.isInteger(digit) && digit >= 0 && digit <= 9);
    assert.equal(
      deriveRoundDigit(SEED, ROUND_ID, "EUR/USD", index),
      digit
    );
  }
});

test("round, asset and movement coordinates produce distinct deterministic streams", () => {
  const baseline = deriveRoundRandom(SEED, ROUND_ID, "EUR/USD", 1);
  assert.notEqual(
    deriveRoundRandom(SEED, ROUND_ID, "GBP/USD", 1),
    baseline
  );
  assert.notEqual(
    deriveRoundRandom(SEED, "22222222-2222-4222-8222-222222222222", "EUR/USD", 1),
    baseline
  );
  assert.notEqual(
    deriveRoundRandom(SEED, ROUND_ID, "EUR/USD", 2),
    baseline
  );
});

test("digit distribution contains all ten digits and totals 100 percent", () => {
  const distribution = deriveRoundDigitPercentages(SEED, ROUND_ID, "EUR/USD", 500);

  assert.equal(distribution.length, 10);
  assert.deepEqual(distribution.map(item => item.digit), [0,1,2,3,4,5,6,7,8,9]);
  assert.equal(distribution.reduce((sum, item) => sum + item.count, 0), 500);
  assert.equal(
    Number(distribution.reduce((sum, item) => sum + item.percentage, 0).toFixed(1)),
    100
  );
  assert.throws(() => deriveRoundDigitPercentages(SEED, ROUND_ID, "EUR/USD", 0));
  assert.throws(() => deriveRoundDigitPercentages(SEED, ROUND_ID, "EUR/USD", 501));
});

test("round seed encryption round-trips and uses a fresh nonce", () => {
  const previousKey = process.env.AUREVEX_ROUND_SEED_ENCRYPTION_KEY;
  process.env.AUREVEX_ROUND_SEED_ENCRYPTION_KEY =
    Buffer.alloc(32, 7).toString("base64");

  try {
    const encryptedOne = encryptRoundSeed(SEED);
    const encryptedTwo = encryptRoundSeed(SEED);

    assert.equal(decryptRoundSeed(encryptedOne), SEED);
    assert.equal(decryptRoundSeed(encryptedTwo), SEED);
    assert.notEqual(encryptedOne, encryptedTwo);
    assert.match(encryptedOne, /^v1:/);
  } finally {
    if (previousKey === undefined) {
      delete process.env.AUREVEX_ROUND_SEED_ENCRYPTION_KEY;
    } else {
      process.env.AUREVEX_ROUND_SEED_ENCRYPTION_KEY = previousKey;
    }
  }
});

test("round seed encryption rejects missing, malformed and incorrect keys", () => {
  const previousKey = process.env.AUREVEX_ROUND_SEED_ENCRYPTION_KEY;

  try {
    delete process.env.AUREVEX_ROUND_SEED_ENCRYPTION_KEY;
    assert.throws(() => encryptRoundSeed(SEED), /not configured/);

    process.env.AUREVEX_ROUND_SEED_ENCRYPTION_KEY = "not-base64";
    assert.throws(() => encryptRoundSeed(SEED), /32-byte key/);

    process.env.AUREVEX_ROUND_SEED_ENCRYPTION_KEY =
      Buffer.alloc(32, 1).toString("base64");
    const encrypted = encryptRoundSeed(SEED);

    process.env.AUREVEX_ROUND_SEED_ENCRYPTION_KEY =
      Buffer.alloc(32, 2).toString("base64");
    assert.throws(() => decryptRoundSeed(encrypted));
  } finally {
    if (previousKey === undefined) {
      delete process.env.AUREVEX_ROUND_SEED_ENCRYPTION_KEY;
    } else {
      process.env.AUREVEX_ROUND_SEED_ENCRYPTION_KEY = previousKey;
    }
  }
});

test("tampered and malformed encrypted round seeds are rejected", () => {
  const previousKey = process.env.AUREVEX_ROUND_SEED_ENCRYPTION_KEY;
  process.env.AUREVEX_ROUND_SEED_ENCRYPTION_KEY =
    Buffer.alloc(32, 9).toString("base64");

  try {
    const encrypted = encryptRoundSeed(SEED);
    const parts = encrypted.split(":");
    parts[3] = (parts[3][0] === "A" ? "B" : "A") + parts[3].slice(1);
    assert.throws(() => decryptRoundSeed(parts.join(":")));
    assert.throws(() => decryptRoundSeed("v2:bad"));
    assert.throws(() => encryptRoundSeed("invalid"));
  } finally {
    if (previousKey === undefined) {
      delete process.env.AUREVEX_ROUND_SEED_ENCRYPTION_KEY;
    } else {
      process.env.AUREVEX_ROUND_SEED_ENCRYPTION_KEY = previousKey;
    }
  }
});

test("animation clock returns the expected movement ticks", () => {
  assert.equal(getAnimationTickCount(EPOCH, EPOCH), 0);
  assert.equal(getAnimationTickCount(EPOCH, "2026-12-01T00:00:01.000Z"), 1);
  assert.equal(getAnimationTickCount(EPOCH, "2026-12-01T00:00:11.000Z"), 17);
  assert.equal(getAnimationTickCount(EPOCH, "2026-12-01T00:00:12.000Z"), 18);
  assert.throws(() => getAnimationTickCount("bad-date", EPOCH));
});

test("round movement count is capped at 500 and cannot be negative", () => {
  assert.equal(
    getRoundMovementCount(EPOCH, "2026-12-01T00:00:01.000Z", "2026-12-01T00:00:03.000Z"),
    2
  );
  assert.equal(
    getRoundMovementCount(EPOCH, "2026-12-01T00:00:01.000Z", "2026-12-01T00:20:00.000Z"),
    500
  );
  assert.equal(
    getRoundMovementCount(EPOCH, "2026-12-01T00:00:03.000Z", "2026-12-01T00:00:01.000Z"),
    0
  );
});

test("timed trade entry and expiry map to later market movements", () => {
  const result = getTimedTradeMovementIndexes(
    EPOCH,
    "2026-12-01T00:00:01.000Z",
    "2026-12-01T00:00:02.000Z",
    2
  );

  assert.deepEqual(result, {
    entryMovementIndex: 1,
    expiryMovementIndex: 4
  });
  assert.throws(() =>
    getTimedTradeMovementIndexes(
      EPOCH,
      "2026-12-01T00:00:01.000Z",
      "2026-12-01T00:00:02.000Z",
      0
    )
  );
});

test("trade settlement boundaries are relative to the trade entry time", () => {
  const entry = "2026-12-06T12:00:00.250Z";
  assert.equal(
    getTradeSettlementBoundary(entry, 1).toISOString(),
    "2026-12-06T12:00:02.250Z"
  );
  assert.equal(
    getTradeSettlementBoundary(entry, 3).toISOString(),
    "2026-12-06T12:00:06.250Z"
  );
});

test("trade settlement count advances only at complete two-second intervals", () => {
  const entry = "2026-12-06T12:00:00.250Z";
  assert.equal(getDueTradeSettlementCount(entry, "2026-12-06T12:00:02.249Z"), 0);
  assert.equal(getDueTradeSettlementCount(entry, "2026-12-06T12:00:02.250Z"), 1);
  assert.equal(getDueTradeSettlementCount(entry, "2026-12-06T12:00:06.249Z"), 2);
  assert.equal(getDueTradeSettlementCount(entry, "2026-12-06T12:00:06.250Z"), 3);
  assert.equal(getDueTradeSettlementCount(entry, "2026-12-06T11:59:59.000Z"), 0);
});

test("trade settlement clock rejects invalid inputs", () => {
  assert.throws(() => getTradeSettlementBoundary("bad-date", 1));
  assert.throws(() => getTradeSettlementBoundary("2026-12-06T12:00:00Z", 0));
  assert.throws(() => getTradeSettlementBoundary("2026-12-06T12:00:00Z", 1, 0));
  assert.throws(() => getDueTradeSettlementCount("2026-12-06T12:00:00Z", "bad-date"));
});

test("trade settlement boundaries resolve to the latest completed market animation tick", () => {
  const epoch = "2026-12-06T12:00:00.000Z";
  const entry = "2026-12-06T12:00:00.250Z";

  // At entry + 2s, the animation has completed the 2s movement.
  assert.equal(
    getTradeSettlementAnimationTickIndex(epoch, entry, 1),
    2
  );

  // At entry + 4s, the completed movement count is 5 (3.5s, 4s).
  assert.equal(
    getTradeSettlementAnimationTickIndex(epoch, entry, 2),
    5
  );
});

test("trade settlement animation tick advances beyond the entry tick", () => {
  const epoch = "2026-12-06T12:00:00.000Z";
  const entry = "2026-12-06T12:00:02.000Z";

  assert.equal(
    getTradeSettlementAnimationTickIndex(epoch, entry, 1),
    5
  );
});


test("two-second settlement ticks remain strictly increasing across every animation phase", () => {
  const epochMs = Date.parse(EPOCH);

  // Exercise every 100ms entry phase through the complete 11-second cycle.
  for (let phaseMs = 0; phaseMs < 11_000; phaseMs += 100) {
    const entry = new Date(epochMs + phaseMs).toISOString();
    let previousTick = getAnimationTickCount(EPOCH, entry);

    for (let settlementNumber = 1; settlementNumber <= 30; settlementNumber += 1) {
      const tick = getTradeSettlementAnimationTickIndex(
        EPOCH,
        entry,
        settlementNumber,
        2
      );

      assert.ok(
        tick > previousTick,
        `tick must advance: phase=${phaseMs}ms interval=${settlementNumber}`
      );
      previousTick = tick;
    }
  }
});

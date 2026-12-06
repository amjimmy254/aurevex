const CYCLE_DURATION_MS = 11_000;

const MOVEMENT_OFFSETS_MS = [
  1_000,
  2_000,
  3_000,
  3_500,
  4_000,
  4_500,
  5_000,
  5_500,
  6_000,
  7_000,
  8_000,
  8_500,
  9_000,
  9_500,
  10_000,
  10_500,
  11_000
] as const;

const MOVEMENTS_PER_CYCLE = MOVEMENT_OFFSETS_MS.length;

export function getAnimationTickCount(
  epochStartedAt: Date | string,
  currentTime: Date | string = new Date()
): number {
  const epoch = new Date(epochStartedAt).getTime();
  const current = new Date(currentTime).getTime();

  if (!Number.isFinite(epoch) || !Number.isFinite(current)) {
    throw new Error("Invalid animation clock timestamp.");
  }

  const elapsed = current - epoch;

  if (elapsed <= 0) {
    return 0;
  }

  const completedCycles = Math.floor(
    elapsed / CYCLE_DURATION_MS
  );

  const remainingMs = elapsed % CYCLE_DURATION_MS;

  const movementsInCurrentCycle =
    MOVEMENT_OFFSETS_MS.filter(
      (offset) => offset <= remainingMs
    ).length;

  return (
    completedCycles * MOVEMENTS_PER_CYCLE +
    movementsInCurrentCycle
  );
}

export function getRoundMovementCount(
  epochStartedAt: Date | string,
  roundStartedAt: Date | string,
  currentTime: Date | string = new Date()
): number {
  const roundStartTick = getAnimationTickCount(
    epochStartedAt,
    roundStartedAt
  );

  const currentTick = getAnimationTickCount(
    epochStartedAt,
    currentTime
  );

  return Math.max(
    0,
    Math.min(500, currentTick - roundStartTick)
  );
}
export function getTimedTradeMovementIndexes(
  epochStartedAt: Date | string,
  roundStartedAt: Date | string,
  entryTime: Date | string,
  durationSeconds: number
): { entryMovementIndex: number; expiryMovementIndex: number } {
  if (
    !Number.isSafeInteger(durationSeconds) ||
    durationSeconds <= 0
  ) {
    throw new Error("Invalid trade duration.");
  }

  const entryMs = new Date(entryTime).getTime();

  if (!Number.isFinite(entryMs)) {
    throw new Error("Invalid trade entry time.");
  }

  const expiryTime = new Date(
    entryMs + durationSeconds * 1000
  );

  const entryMovementIndex = getRoundMovementCount(
    epochStartedAt,
    roundStartedAt,
    new Date(entryMs)
  );

  const expiryMovementIndex = getRoundMovementCount(
    epochStartedAt,
    roundStartedAt,
    expiryTime
  );

  if (
    entryMovementIndex < 1 ||
    expiryMovementIndex <= entryMovementIndex ||
    expiryMovementIndex > 500
  ) {
    throw new Error("Trade duration exceeds the available round movements.");
  }

  return { entryMovementIndex, expiryMovementIndex };
}

export function getAnimationMovementTimestamp(
  epochStartedAt: Date | string,
  tickIndex: number
): Date {
  if (!Number.isSafeInteger(tickIndex) || tickIndex < 1) {
    throw new Error("Invalid animation tick index.");
  }

  const epoch = new Date(epochStartedAt).getTime();

  if (!Number.isFinite(epoch)) {
    throw new Error("Invalid animation clock timestamp.");
  }

  const cycleIndex = Math.floor(
    (tickIndex - 1) / MOVEMENTS_PER_CYCLE
  );

  const offsetIndex =
    (tickIndex - 1) % MOVEMENTS_PER_CYCLE;

  return new Date(
    epoch +
    cycleIndex * CYCLE_DURATION_MS +
    MOVEMENT_OFFSETS_MS[offsetIndex]
  );
}

export function getTradeSettlementBoundary(
  entryTime: Date | string,
  settlementNumber: number,
  intervalSeconds = 2
): Date {
  const entryMs = new Date(entryTime).getTime();

  if (!Number.isFinite(entryMs)) {
    throw new Error("Invalid trade entry time.");
  }
  if (!Number.isSafeInteger(settlementNumber) || settlementNumber < 1) {
    throw new Error("Invalid settlement number.");
  }
  if (!Number.isSafeInteger(intervalSeconds) || intervalSeconds < 1) {
    throw new Error("Invalid settlement interval.");
  }

  return new Date(entryMs + settlementNumber * intervalSeconds * 1000);
}

export function getDueTradeSettlementCount(
  entryTime: Date | string,
  currentTime: Date | string = new Date(),
  intervalSeconds = 2
): number {
  const entryMs = new Date(entryTime).getTime();
  const currentMs = new Date(currentTime).getTime();

  if (!Number.isFinite(entryMs) || !Number.isFinite(currentMs)) {
    throw new Error("Invalid trade settlement timestamp.");
  }
  if (!Number.isSafeInteger(intervalSeconds) || intervalSeconds < 1) {
    throw new Error("Invalid settlement interval.");
  }

  return Math.max(
    0,
    Math.floor((currentMs - entryMs) / (intervalSeconds * 1000))
  );
}

export function getTradeSettlementAnimationTickIndex(
  epochStartedAt: Date | string,
  entryTime: Date | string,
  settlementNumber: number,
  intervalSeconds = 2
): number {
  const boundary = getTradeSettlementBoundary(
    entryTime,
    settlementNumber,
    intervalSeconds
  );
  const entryTick = getAnimationTickCount(epochStartedAt, entryTime);
  const settlementTick = getAnimationTickCount(epochStartedAt, boundary);

  if (settlementTick <= entryTick) {
    throw new Error("No market movement is available after trade entry for this settlement.");
  }

  return settlementTick;
}

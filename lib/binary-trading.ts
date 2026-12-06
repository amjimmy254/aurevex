export const BINARY_PAYOUT_MULTIPLIER = 1.95;
export const MIN_RISK_MULTIPLIER = 2;
export const MAX_RISK_MULTIPLIER = 10;

export function calculateBinaryExposure(
  baseStake: number,
  riskMultiplier: number
): number {
  if (
    !Number.isFinite(baseStake) ||
    baseStake <= 0 ||
    !Number.isInteger(riskMultiplier) ||
    (riskMultiplier !== 1 && riskMultiplier < MIN_RISK_MULTIPLIER) ||
    riskMultiplier > MAX_RISK_MULTIPLIER
  ) {
    throw new Error("Invalid stake or risk multiplier.");
  }
  return Number((baseStake * riskMultiplier).toFixed(2));
}

export function calculateBinaryPayout(
  exposure: number,
  won: boolean
): number {
  if (!Number.isFinite(exposure) || exposure < 0) {
    throw new Error("Invalid trade exposure.");
  }
  return won
    ? Number((exposure * BINARY_PAYOUT_MULTIPLIER).toFixed(2))
    : 0;
}

export function calculateBinaryNetResult(
  exposure: number,
  won: boolean
): number {
  return Number((calculateBinaryPayout(exposure, won) - exposure).toFixed(2));
}

export function calculateBinarySessionNetResult(
  previousNet: number,
  exposure: number,
  won: boolean
): number {
  if (!Number.isFinite(previousNet)) {
    throw new Error("Invalid previous session result.");
  }
  return Number((previousNet + calculateBinaryNetResult(exposure, won)).toFixed(2));
}

export function isBinaryDigitWinner(
  contractType: "EVEN_ODD" | "OVER_UNDER",
  prediction: string,
  digit: number,
  selectedDigit?: number | null
): boolean {
  if (!Number.isInteger(digit) || digit < 0 || digit > 9) return false;
  if (contractType === "EVEN_ODD") {
    return prediction === "EVEN"
      ? digit % 2 === 0
      : prediction === "ODD"
        ? digit % 2 === 1
        : false;
  }
  if (!Number.isInteger(selectedDigit)) return false;
  return prediction === "OVER"
    ? digit > Number(selectedDigit)
    : prediction === "UNDER"
      ? digit < Number(selectedDigit)
      : false;
}

/**
 * PalPluss B2C fees are charged from AUREVEX's pre-funded service wallet.
 * Under Option B, the customer's requested payout is preserved in full and
 * the tiered provider fee is added to the customer's total wallet deduction.
 */
export const PALPLUSS_B2C_FEE_SCHEDULE_VERSION = "2026-12-04-option-b";

const FIXED_FEE_TIERS: Array<{ max: number; fee: number }> = [
  { max: 49, fee: 6 },
  { max: 499, fee: 12 },
  { max: 999, fee: 18 },
  { max: 1499, fee: 23 },
  { max: 2499, fee: 30 },
  { max: 3499, fee: 33 },
  { max: 4999, fee: 40 },
  { max: 7499, fee: 50 },
  { max: 9999, fee: 55 },
  { max: 14999, fee: 65 },
  { max: 19999, fee: 85 },
  { max: 34999, fee: 110 },
  { max: 49999, fee: 150 },
  { max: 149999, fee: 170 },
  { max: 249999, fee: 200 }
];

/** Fee for the exact whole-KES payout amount submitted to PalPluss. */
export function getPalplussB2cFeeKES(payoutAmountKES: number): number {
  if (!Number.isSafeInteger(payoutAmountKES) || payoutAmountKES < 1) {
    throw new Error("Payout amount must be a positive whole KES amount.");
  }

  if (payoutAmountKES >= 250000) {
    return Math.ceil(payoutAmountKES * 0.02);
  }

  const tier = FIXED_FEE_TIERS.find(({ max }) => payoutAmountKES <= max);
  if (!tier) {
    throw new Error("No PalPluss B2C fee tier is configured.");
  }

  return tier.fee;
}

/**
 * Preserve the requested M-Pesa payout and add the provider fee on top.
 * The fee tier is calculated from the exact requested payout amount.
 */
export function getPalplussB2cWithdrawalBreakdown(requestedAmountKES: number) {
  if (!Number.isSafeInteger(requestedAmountKES) || requestedAmountKES < 10) {
    throw new Error("Requested payout must be at least KES 10.");
  }

  const feeKES = getPalplussB2cFeeKES(requestedAmountKES);
  const grossAmountKES = requestedAmountKES + feeKES;

  if (!Number.isSafeInteger(grossAmountKES)) {
    throw new Error("Total withdrawal deduction is invalid.");
  }

  return {
    requestedAmountKES,
    grossAmountKES,
    feeKES,
    netPayoutKES: requestedAmountKES,
    unusedAmountKES: 0
  };
}

/**
 * When PalPluss confirms a payout failed after processing, return the net
 * payout to the customer while retaining the provider fee charged for the
 * attempted payout. Pre-submission rejections use the separate full-release
 * path in the withdrawal endpoint.
 */
export function getPalplussB2cProviderFailureSettlement(
  grossAmountKES: number,
  feeKES: number,
  netPayoutKES: number
) {
  if (
    !Number.isSafeInteger(grossAmountKES) || grossAmountKES < 10 ||
    !Number.isSafeInteger(feeKES) || feeKES < 0 ||
    !Number.isSafeInteger(netPayoutKES) || netPayoutKES < 10 ||
    grossAmountKES !== feeKES + netPayoutKES
  ) {
    throw new Error("Invalid PalPluss failed-payout settlement amounts.");
  }

  return {
    reservedAmountKES: grossAmountKES,
    refundAmountKES: netPayoutKES,
    retainedFeeKES: feeKES
  };
}

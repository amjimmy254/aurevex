/**
 * PalPluss B2C fees are charged from AUREVEX's pre-funded service wallet
 * based on the actual payout amount sent to the recipient.
 *
 * AUREVEX treats the user's entered amount as the maximum gross debit.
 * The helper finds the largest whole-KES recipient payout whose payout plus
 * PalPluss's fee fits within that budget. Any unused KES remains in the
 * customer's available wallet balance.
 */
export const PALPLUSS_B2C_FEE_SCHEDULE_VERSION = "2026-12-03";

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
 * Calculate the largest payout that fits within the customer's gross budget.
 * Binary search handles fee-tier jumps without charging the customer more
 * than the amount they entered or sending an amount whose fee is mispriced.
 */
export function getPalplussB2cWithdrawalBreakdown(requestedAmountKES: number) {
  if (!Number.isSafeInteger(requestedAmountKES) || requestedAmountKES < 10) {
    throw new Error("Withdrawal budget must be at least KES 10.");
  }

  let low = 10;
  let high = requestedAmountKES;
  let netPayoutKES = 0;

  while (low <= high) {
    const candidate = Math.floor((low + high) / 2);
    const candidateFee = getPalplussB2cFeeKES(candidate);
    const totalCost = candidate + candidateFee;

    if (totalCost <= requestedAmountKES) {
      netPayoutKES = candidate;
      low = candidate + 1;
    } else {
      high = candidate - 1;
    }
  }

  if (netPayoutKES < 10) {
    throw new Error("Withdrawal budget cannot cover the PalPluss fee and minimum payout.");
  }

  const feeKES = getPalplussB2cFeeKES(netPayoutKES);
  const grossAmountKES = netPayoutKES + feeKES;
  const unusedAmountKES = requestedAmountKES - grossAmountKES;

  return {
    requestedAmountKES,
    grossAmountKES,
    feeKES,
    netPayoutKES,
    unusedAmountKES
  };
}

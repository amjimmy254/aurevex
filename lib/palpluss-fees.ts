/**
 * AUREVEX PalPluss B2C fee schedule.
 * The customer pays the fee: gross withdrawal is debited, and the recipient
 * receives gross minus this fee. Amounts are whole KES.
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

export function getPalplussB2cFeeKES(grossAmountKES: number): number {
  if (!Number.isSafeInteger(grossAmountKES) || grossAmountKES < 1) {
    throw new Error("Withdrawal amount must be a positive whole KES amount.");
  }

  if (grossAmountKES >= 250000) {
    return Math.ceil(grossAmountKES * 0.02);
  }

  const tier = FIXED_FEE_TIERS.find(({ max }) => grossAmountKES <= max);
  if (!tier) {
    throw new Error("No PalPluss B2C fee tier is configured.");
  }

  return tier.fee;
}

export function getPalplussB2cWithdrawalBreakdown(grossAmountKES: number) {
  const feeKES = getPalplussB2cFeeKES(grossAmountKES);
  const netPayoutKES = grossAmountKES - feeKES;

  if (!Number.isSafeInteger(netPayoutKES) || netPayoutKES < 10) {
    throw new Error("Withdrawal amount is too small after the PalPluss fee.");
  }

  return { grossAmountKES, feeKES, netPayoutKES };
}

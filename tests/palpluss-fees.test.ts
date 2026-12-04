import test from "node:test";
import assert from "node:assert/strict";
import {
  getPalplussB2cFeeKES,
  getPalplussB2cWithdrawalBreakdown,
  getPalplussB2cProviderFailureSettlement
} from "../lib/palpluss-fees.ts";

test("Option B preserves the full requested payout and adds the fee", () => {
  assert.deepEqual(getPalplussB2cWithdrawalBreakdown(652), {
    requestedAmountKES: 652,
    grossAmountKES: 670,
    feeKES: 18,
    netPayoutKES: 652,
    unusedAmountKES: 0
  });
});

test("all fixed fee tier boundaries resolve to the configured fee", () => {
  const cases: Array<[number, number]> = [
    [10, 6], [49, 6], [50, 12], [499, 12], [500, 18], [999, 18],
    [1000, 23], [1499, 23], [1500, 30], [2499, 30], [2500, 33],
    [3499, 33], [3500, 40], [4999, 40], [5000, 50], [7499, 50],
    [7500, 55], [9999, 55], [10000, 65], [14999, 65], [15000, 85],
    [19999, 85], [20000, 110], [34999, 110], [35000, 150],
    [49999, 150], [50000, 170], [149999, 170], [150000, 200],
    [249999, 200]
  ];

  for (const [amount, expectedFee] of cases) {
    assert.equal(getPalplussB2cFeeKES(amount), expectedFee, `KES ${amount}`);
  }
});

test("large withdrawals use the 2 percent fee rounded up", () => {
  assert.equal(getPalplussB2cFeeKES(250000), 5000);
  assert.equal(getPalplussB2cFeeKES(250001), 5001);
});

test("withdrawal breakdown balances total deduction = fee + full payout", () => {
  for (const amount of [10, 49, 50, 652, 999, 1000, 1499, 2500, 249999, 250000, 500001]) {
    const result = getPalplussB2cWithdrawalBreakdown(amount);
    assert.equal(result.grossAmountKES, result.feeKES + result.netPayoutKES);
    assert.equal(result.netPayoutKES, amount);
    assert.equal(result.requestedAmountKES, amount);
    assert.equal(result.unusedAmountKES, 0);
  }
});

test("invalid, fractional, and unsafe amounts are rejected", () => {
  for (const amount of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => getPalplussB2cFeeKES(amount));
  }

  for (const amount of [0, 9, -10, 10.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => getPalplussB2cWithdrawalBreakdown(amount));
  }
});


test("provider-confirmed failed payout refunds net and retains the fee", () => {
  assert.deepEqual(getPalplussB2cProviderFailureSettlement(670, 18, 652), {
    reservedAmountKES: 670,
    refundAmountKES: 652,
    retainedFeeKES: 18
  });
});

test("legacy failed payouts with no recorded fee refund the full amount", () => {
  assert.deepEqual(getPalplussB2cProviderFailureSettlement(652, 0, 652), {
    reservedAmountKES: 652,
    refundAmountKES: 652,
    retainedFeeKES: 0
  });
});

test("inconsistent failed payout settlement amounts are rejected", () => {
  assert.throws(() => getPalplussB2cProviderFailureSettlement(670, 18, 650));
  assert.throws(() => getPalplussB2cProviderFailureSettlement(670, -1, 671));
});

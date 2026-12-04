import test from "node:test";
import assert from "node:assert/strict";
import {
  getPalplussB2cFeeKES,
  getPalplussB2cWithdrawalBreakdown
} from "../lib/palpluss-fees";

test("customer budget covers the exact payout and PalPluss fee", () => {
  assert.deepEqual(getPalplussB2cWithdrawalBreakdown(652), {
    requestedAmountKES: 652,
    grossAmountKES: 652,
    feeKES: 18,
    netPayoutKES: 634,
    unusedAmountKES: 0
  });
});

test("all fixed fee tier boundaries resolve to the configured fee", () => {
  const cases: Array<[number, number]> = [
    [10, 6],
    [49, 6],
    [50, 12],
    [499, 12],
    [500, 18],
    [999, 18],
    [1000, 23],
    [1499, 23],
    [1500, 30],
    [2499, 30],
    [2500, 33],
    [3499, 33],
    [3500, 40],
    [4999, 40],
    [5000, 50],
    [7499, 50],
    [7500, 55],
    [9999, 55],
    [10000, 65],
    [14999, 65],
    [15000, 85],
    [19999, 85],
    [20000, 110],
    [34999, 110],
    [35000, 150],
    [49999, 150],
    [50000, 170],
    [149999, 170],
    [150000, 200],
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

test("withdrawal breakdown never exceeds the customer's requested budget", () => {
  for (const amount of [16, 49, 50, 652, 999, 1000, 1499, 2500, 249999, 250000, 255000, 500001]) {
    const result = getPalplussB2cWithdrawalBreakdown(amount);
    assert.equal(result.grossAmountKES, result.feeKES + result.netPayoutKES);
    assert.ok(result.grossAmountKES <= amount);
    assert.equal(result.requestedAmountKES, amount);
    assert.equal(result.unusedAmountKES, amount - result.grossAmountKES);
  }

  assert.deepEqual(getPalplussB2cWithdrawalBreakdown(255000), {
    requestedAmountKES: 255000,
    grossAmountKES: 255000,
    feeKES: 5000,
    netPayoutKES: 250000,
    unusedAmountKES: 0
  });
});

test("invalid, fractional, and unsafe amounts are rejected", () => {
  for (const amount of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => getPalplussB2cFeeKES(amount));
  }

  for (const amount of [0, 9, -10, 10.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => getPalplussB2cWithdrawalBreakdown(amount));
  }
});

import test from "node:test";
import assert from "node:assert/strict";

import {
  calculateBinaryExposure,
  calculateBinaryPayout,
  calculateBinaryNetResult,
  calculateBinarySessionNetResult,
  isBinaryDigitWinner
} from "../lib/binary-trading.ts";

test("3x on a $10 stake creates $30 exposure", () => {
  assert.equal(calculateBinaryExposure(10, 3), 30);
});

test("3x winning trade returns $58.50 and nets $28.50", () => {
  const exposure = calculateBinaryExposure(10, 3);
  assert.equal(calculateBinaryPayout(exposure, true), 58.5);
  assert.equal(calculateBinaryNetResult(exposure, true), 28.5);
});

test("3x losing trade loses the full $30 exposure", () => {
  const exposure = calculateBinaryExposure(10, 3);
  assert.equal(calculateBinaryPayout(exposure, false), 0);
  assert.equal(calculateBinaryNetResult(exposure, false), -30);
});

test("risk multiplier is limited to integer values from 2 through 10", () => {
  assert.equal(calculateBinaryExposure(10, 1), 10); // Legacy trades remain supported.
  assert.throws(() => calculateBinaryExposure(10, 11));
  assert.throws(() => calculateBinaryExposure(10, 2.5));
});

test("cumulative session P/L keeps adding wins and losses", () => {
  let result = 0;
  result = calculateBinarySessionNetResult(result, 10, true);
  assert.equal(result, 9.5);
  result = calculateBinarySessionNetResult(result, 10, true);
  assert.equal(result, 19);
  result = calculateBinarySessionNetResult(result, 10, true);
  assert.equal(result, 28.5);
  result = calculateBinarySessionNetResult(result, 10, false);
  assert.equal(result, 18.5);
});

test("cumulative losses are not capped at one stake", () => {
  let result = 0;
  result = calculateBinarySessionNetResult(result, 10, false);
  result = calculateBinarySessionNetResult(result, 10, false);
  result = calculateBinarySessionNetResult(result, 10, false);
  assert.equal(result, -30);
});

test("cumulative P/L respects the selected risk multiplier exposure", () => {
  const exposure = calculateBinaryExposure(10, 3);
  assert.equal(calculateBinarySessionNetResult(0, exposure, true), 28.5);
  assert.equal(calculateBinarySessionNetResult(0, exposure, false), -30);
});

test("OVER 5 wins only on digits 6 through 9", () => {
  for (let digit = 0; digit <= 5; digit++) {
    assert.equal(isBinaryDigitWinner("OVER_UNDER", "OVER", digit, 5), false);
  }
  for (let digit = 6; digit <= 9; digit++) {
    assert.equal(isBinaryDigitWinner("OVER_UNDER", "OVER", digit, 5), true);
  }
});

test("UNDER 4 wins only on digits 0 through 3", () => {
  for (let digit = 0; digit <= 3; digit++) {
    assert.equal(isBinaryDigitWinner("OVER_UNDER", "UNDER", digit, 4), true);
  }
  for (let digit = 4; digit <= 9; digit++) {
    assert.equal(isBinaryDigitWinner("OVER_UNDER", "UNDER", digit, 4), false);
  }
});

test("EVEN and ODD predictions are mutually exclusive", () => {
  for (let digit = 0; digit <= 9; digit++) {
    assert.notEqual(
      isBinaryDigitWinner("EVEN_ODD", "EVEN", digit),
      isBinaryDigitWinner("EVEN_ODD", "ODD", digit)
    );
  }
});

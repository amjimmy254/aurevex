import test from "node:test";
import assert from "node:assert/strict";
import { AUTO_SETTINGS_DEFAULTS, parseAutoSettings } from "../lib/auto-settings.mjs";

test("provides documented AUTO defaults", () => {
  assert.deepEqual(AUTO_SETTINGS_DEFAULTS, { stopLoss: 999, profitTarget: 100, multiplier: 2 });
});

test("accepts valid limits and multiplier range", () => {
  assert.deepEqual(parseAutoSettings({ stopLoss: "250", profitTarget: 500, multiplier: 10 }), {
    stopLoss: 250, profitTarget: 500, multiplier: 10
  });
});

test("rejects invalid limits and multipliers", () => {
  for (const input of [
    null, [], {}, { stopLoss: 0, profitTarget: 1, multiplier: 2 },
    { stopLoss: 1, profitTarget: 1000001, multiplier: 2 },
    { stopLoss: 1, profitTarget: 1, multiplier: 1 },
    { stopLoss: 1, profitTarget: 1, multiplier: 2.5 },
    { stopLoss: Infinity, profitTarget: 1, multiplier: 2 }
  ]) assert.equal(parseAutoSettings(input), null);
});

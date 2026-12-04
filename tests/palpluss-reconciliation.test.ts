import test from "node:test";
import assert from "node:assert/strict";
import { matchPalplussTransaction } from "../lib/palpluss-reconciliation.ts";

const providerTx = {
  external_reference: "PALPLUSS_WITHDRAWAL:user:key",
  transaction_id: "provider-123",
  type: "B2C",
  status: "SUCCESS",
  amount: "652.00",
  currency: "KES",
  phone_number: "254712345678"
};

test("matches Option B using net payout rather than gross wallet deduction", () => {
  const result = matchPalplussTransaction({
    reference: "PALPLUSS_WITHDRAWAL:user:key",
    amount_cents: 65200,
    phone: "254712345678"
  }, [providerTx]);

  assert.equal(result.matchStatus, "EXACT_MATCH");
  assert.equal(result.candidates[0]?.transactionId, "provider-123");
});

test("does not match a different amount or destination phone", () => {
  const amountMismatch = matchPalplussTransaction({
    reference: "PALPLUSS_WITHDRAWAL:user:key",
    amount_cents: 67000,
    phone: "254712345678"
  }, [providerTx]);
  assert.equal(amountMismatch.matchStatus, "DETAIL_MISMATCH");

  const phoneMismatch = matchPalplussTransaction({
    reference: "PALPLUSS_WITHDRAWAL:user:key",
    amount_cents: 65200,
    phone: "254700000000"
  }, [providerTx]);
  assert.equal(phoneMismatch.matchStatus, "DETAIL_MISMATCH");
});

test("reports ambiguous duplicate provider transactions", () => {
  const result = matchPalplussTransaction({
    reference: "PALPLUSS_WITHDRAWAL:user:key",
    amount_cents: 65200,
    phone: "254712345678"
  }, [providerTx, providerTx]);
  assert.equal(result.matchStatus, "AMBIGUOUS");
});

test("reports no provider transaction when reference is absent", () => {
  const result = matchPalplussTransaction({
    reference: "missing-reference",
    amount_cents: 65200,
    phone: "254712345678"
  }, [providerTx]);
  assert.equal(result.matchStatus, "NOT_FOUND");
});

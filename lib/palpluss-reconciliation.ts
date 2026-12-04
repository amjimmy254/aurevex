export type PalplussReconciliationTransaction = {
  external_reference?: string | null;
  currency?: string;
  amount?: number | string;
  phone_number?: string | null;
  transaction_id?: string;
  status?: string;
  type?: string;
};

export function matchPalplussTransaction(
  local: {
    reference: string;
    amount_cents: number | string;
    phone: string;
  },
  transactions: PalplussReconciliationTransaction[]
) {
  const candidates = transactions.filter(
    (tx) => tx.external_reference === local.reference
  );

  const exact = candidates.filter((tx) =>
    tx.currency === "KES" &&
    Number(tx.amount) * 100 === Number(local.amount_cents) &&
    tx.phone_number === local.phone
  );

  return {
    matchStatus:
      exact.length === 1
        ? "EXACT_MATCH"
        : exact.length > 1
          ? "AMBIGUOUS"
          : candidates.length > 0
            ? "DETAIL_MISMATCH"
            : "NOT_FOUND",
    candidates: (exact.length > 0 ? exact : candidates).map((tx) => ({
      transactionId: tx.transaction_id,
      status: tx.status,
      type: tx.type,
      amount: tx.amount,
      currency: tx.currency
    }))
  };
}

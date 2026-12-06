-- Record the 1% genuine-trade platform fee in the wallet ledger.
ALTER TABLE public.real_funds_transactions
  DROP CONSTRAINT IF EXISTS real_funds_transactions_transaction_type_check;

ALTER TABLE public.real_funds_transactions
  ADD CONSTRAINT real_funds_transactions_transaction_type_check
  CHECK (transaction_type = ANY (ARRAY[
    'DEPOSIT'::text,
    'TRADE_EARNING'::text,
    'WITHDRAWAL'::text,
    'WITHDRAWAL_RELEASE'::text,
    'DEPOSIT_REVERSAL'::text,
    'TRADE_STAKE'::text,
    'TRADE_PAYOUT'::text,
    'TRADE_REFUND'::text,
    'PLATFORM_FEE'::text
  ]));

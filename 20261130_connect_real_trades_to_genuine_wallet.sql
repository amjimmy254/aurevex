-- Connect genuine REAL trades to genuine-funds wallets.
-- Existing real_trades rows are preserved.

BEGIN;

-- Genuine trades must reference the genuine wallet,
-- not the simulated/test wallet.
ALTER TABLE public.real_trades
  DROP CONSTRAINT IF EXISTS real_trades_wallet_id_fkey;

ALTER TABLE public.real_trades
  ADD CONSTRAINT real_trades_wallet_id_fkey
  FOREIGN KEY (wallet_id)
  REFERENCES public.real_funds_wallets(id)
  ON DELETE RESTRICT;

-- Permit genuine trade stake, payout and refund ledger entries.
ALTER TABLE public.real_funds_transactions
  DROP CONSTRAINT IF EXISTS real_funds_transactions_transaction_type_check;

ALTER TABLE public.real_funds_transactions
  ADD CONSTRAINT real_funds_transactions_transaction_type_check
  CHECK (
    transaction_type IN (
      'DEPOSIT',
      'TRADE_EARNING',
      'WITHDRAWAL',
      'WITHDRAWAL_RELEASE',
      'DEPOSIT_REVERSAL',
      'TRADE_STAKE',
      'TRADE_PAYOUT',
      'TRADE_REFUND'
    )
  );

COMMIT;

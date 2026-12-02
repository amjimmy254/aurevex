BEGIN;

-- Link every genuine ledger entry to its actual wallet.
ALTER TABLE public.real_funds_transactions
  ADD COLUMN IF NOT EXISTS wallet_id UUID;

UPDATE public.real_funds_transactions t
SET wallet_id = w.id
FROM public.real_funds_wallets w
WHERE w.user_id = t.user_id
  AND t.wallet_id IS NULL;

-- Stop safely if any transaction cannot be linked.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.real_funds_transactions
    WHERE wallet_id IS NULL
  ) THEN
    RAISE EXCEPTION
      'Cannot link every genuine transaction to a wallet';
  END IF;
END $$;

ALTER TABLE public.real_funds_transactions
  ALTER COLUMN wallet_id SET NOT NULL;

-- Enforce that each trade and ledger entry belongs
-- to the same user as its wallet.
ALTER TABLE public.real_funds_wallets
  ADD CONSTRAINT real_funds_wallets_id_user_unique
  UNIQUE (id, user_id);

ALTER TABLE public.real_trades
  DROP CONSTRAINT IF EXISTS real_trades_wallet_id_fkey;

ALTER TABLE public.real_trades
  ADD CONSTRAINT real_trades_wallet_owner_fkey
  FOREIGN KEY (wallet_id, user_id)
  REFERENCES public.real_funds_wallets (id, user_id)
  ON DELETE RESTRICT;

ALTER TABLE public.real_funds_transactions
  ADD CONSTRAINT real_funds_transactions_wallet_owner_fkey
  FOREIGN KEY (wallet_id, user_id)
  REFERENCES public.real_funds_wallets (id, user_id)
  ON DELETE RESTRICT;

-- Prevent two simultaneously open genuine trades per user.
CREATE UNIQUE INDEX IF NOT EXISTS
  real_trades_one_open_per_user_idx
ON public.real_trades (user_id)
WHERE status = 'OPEN';

CREATE INDEX IF NOT EXISTS
  real_funds_transactions_wallet_created_idx
ON public.real_funds_transactions (wallet_id, created_at DESC);

COMMIT;

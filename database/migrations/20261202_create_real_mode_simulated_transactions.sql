BEGIN;

CREATE TABLE IF NOT EXISTS public.real_mode_simulated_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  wallet_id uuid NOT NULL
    REFERENCES public.real_wallets(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL
    REFERENCES public.app_users(id) ON DELETE RESTRICT,
  transaction_type text NOT NULL
    CHECK (transaction_type IN ('TRADE_STAKE', 'TRADE_PAYOUT', 'TRADE_REFUND')),
  status text NOT NULL
    CHECK (status IN ('SUCCEEDED', 'FAILED')),
  amount numeric NOT NULL CHECK (amount > 0),
  currency text NOT NULL DEFAULT 'KES'
    CHECK (currency = 'KES'),
  provider text NOT NULL DEFAULT 'AUREVEX_SIMULATION',
  idempotency_key text NOT NULL UNIQUE,
  note text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS
  real_mode_simulated_transactions_user_created_idx
ON public.real_mode_simulated_transactions (user_id, created_at DESC);

COMMIT;

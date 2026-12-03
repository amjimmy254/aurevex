BEGIN;

-- Track the running result of each Real trading session.
ALTER TABLE public.real_trades
  ADD COLUMN IF NOT EXISTS consecutive_loss_usd
    NUMERIC(18,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS session_net_profit_usd
    NUMERIC(18,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS processed_movement_count
    INTEGER NOT NULL DEFAULT 0;

-- Record each market movement exactly once per session.
CREATE TABLE IF NOT EXISTS public.real_trade_movements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

  trade_id UUID NOT NULL
    REFERENCES public.real_trades(id) ON DELETE RESTRICT,

  round_id UUID NOT NULL
    REFERENCES public.market_rounds(id) ON DELETE RESTRICT,

  movement_index INTEGER NOT NULL
    CHECK (movement_index BETWEEN 1 AND 500),

  market_digit SMALLINT NOT NULL
    CHECK (market_digit BETWEEN 0 AND 9),

  stake_amount NUMERIC(18,2) NOT NULL
    CHECK (stake_amount > 0),

  payout_amount NUMERIC(18,2) NOT NULL DEFAULT 0
    CHECK (payout_amount >= 0),

  net_result_kes NUMERIC(18,2) NOT NULL,

  net_result_usd NUMERIC(18,2) NOT NULL,

  outcome TEXT NOT NULL
    CHECK (outcome IN ('WIN', 'LOSS')),

  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT real_trade_movement_once
    UNIQUE (trade_id, round_id, movement_index)
);

CREATE INDEX IF NOT EXISTS real_trade_movements_trade_idx
  ON public.real_trade_movements (trade_id, created_at);

COMMIT;

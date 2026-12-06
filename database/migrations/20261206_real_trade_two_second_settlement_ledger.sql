BEGIN;

-- Keep legacy movement-based sessions distinguishable from new 2-second
-- sessions. Existing rows remain NULL and retain their legacy accounting.
ALTER TABLE public.real_trades
  ADD COLUMN IF NOT EXISTS settlement_interval_seconds SMALLINT,
  ADD COLUMN IF NOT EXISTS processed_settlement_count BIGINT NOT NULL DEFAULT 0;

ALTER TABLE public.real_trades
  ADD CONSTRAINT real_trades_settlement_interval_check
  CHECK (
    settlement_interval_seconds IS NULL
    OR settlement_interval_seconds = 2
  );


-- Audit ledger for trade-relative two-second genuine-trade settlements.
-- This migration only creates the ledger; it does not alter existing
-- wallet balances, trade records, payment settings, or settlement behavior.
CREATE TABLE IF NOT EXISTS public.real_trade_settlements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

  trade_id UUID NOT NULL
    REFERENCES public.real_trades(id) ON DELETE RESTRICT,

  settlement_index BIGINT NOT NULL
    CHECK (settlement_index >= 1),

  boundary_at TIMESTAMPTZ NOT NULL,

  animation_tick_index BIGINT NOT NULL
    CHECK (animation_tick_index >= 1),

  round_id UUID NOT NULL,
  movement_index INTEGER NOT NULL
    CHECK (movement_index BETWEEN 1 AND 500),

  market_digit SMALLINT NOT NULL
    CHECK (market_digit BETWEEN 0 AND 9),

  outcome TEXT NOT NULL
    CHECK (outcome IN ('WIN', 'LOSS')),

  stake_amount NUMERIC(18, 2) NOT NULL
    CHECK (stake_amount >= 0),

  payout_amount NUMERIC(18, 2) NOT NULL
    CHECK (payout_amount >= 0),

  net_result_kes NUMERIC(18, 2) NOT NULL,
  net_result_usd NUMERIC(18, 2) NOT NULL,

  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT real_trade_settlements_round_movement_fk
    FOREIGN KEY (round_id, movement_index)
    REFERENCES public.market_round_movements(round_id, movement_index)
    ON DELETE RESTRICT,

  -- Retries can never create or pay the same interval twice.
  CONSTRAINT real_trade_settlements_trade_interval_unique
    UNIQUE (trade_id, settlement_index),

  -- A market movement cannot be reused for two intervals of one trade.
  CONSTRAINT real_trade_settlements_trade_movement_unique
    UNIQUE (trade_id, round_id, movement_index)
);

CREATE INDEX IF NOT EXISTS real_trade_settlements_trade_created_idx
  ON public.real_trade_settlements (trade_id, created_at DESC);

CREATE INDEX IF NOT EXISTS real_trade_settlements_round_tick_idx
  ON public.real_trade_settlements (round_id, animation_tick_index);

COMMIT;

BEGIN;

-- Open-ended genuine trades have no automatic expiry.
ALTER TABLE public.real_trades
  DROP CONSTRAINT real_trades_round_indexes_check,
  DROP CONSTRAINT real_trades_expiry_seconds_check,
  DROP CONSTRAINT real_trades_status_check;

ALTER TABLE public.real_trades
  ALTER COLUMN expiry_seconds DROP NOT NULL,
  ALTER COLUMN expiry_movement_index DROP NOT NULL;

-- Record exactly how and where each trade closes.
ALTER TABLE public.real_trades
  ADD COLUMN exit_round_id UUID
    REFERENCES public.market_rounds(id) ON DELETE RESTRICT,
  ADD COLUMN exit_movement_index INTEGER,
  ADD COLUMN close_reason TEXT;

-- Retain compatibility with historical trades.
ALTER TABLE public.real_trades
  ADD CONSTRAINT real_trades_expiry_seconds_check
    CHECK (expiry_seconds IS NULL OR expiry_seconds > 0),

  ADD CONSTRAINT real_trades_round_indexes_check
    CHECK (
      entry_movement_index BETWEEN 1 AND 500
      AND (
        expiry_movement_index IS NULL
        OR expiry_movement_index BETWEEN entry_movement_index AND 500
      )
    ),

  ADD CONSTRAINT real_trades_status_check
    CHECK (
      status IN (
        'OPEN',
        'WON',
        'LOST',
        'DRAW',
        'CANCELLED',
        'CASHED_OUT'
      )
    ),

  ADD CONSTRAINT real_trades_exit_movement_check
    CHECK (
      (
        exit_round_id IS NULL
        AND exit_movement_index IS NULL
      )
      OR
      (
        exit_round_id IS NOT NULL
        AND exit_movement_index BETWEEN 1 AND 500
      )
    ),

  ADD CONSTRAINT real_trades_close_reason_check
    CHECK (
      close_reason IS NULL
      OR close_reason IN (
        'MANUAL_CASH_OUT',
        'PROFIT_TARGET',
        'STOP_LOSS',
        'ZERO_BALANCE'
      )
    );

CREATE INDEX real_trades_exit_round_idx
  ON public.real_trades (exit_round_id, exit_movement_index);

COMMIT;

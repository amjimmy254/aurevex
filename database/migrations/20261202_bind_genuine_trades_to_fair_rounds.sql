BEGIN;

-- Genuine trades must reference the exact provably-fair round
-- and the movement indexes that determine their outcome.
ALTER TABLE public.real_trades
  ADD COLUMN round_id UUID NOT NULL
    REFERENCES public.market_rounds(id) ON DELETE RESTRICT,
  ADD COLUMN entry_movement_index INTEGER NOT NULL,
  ADD COLUMN expiry_movement_index INTEGER NOT NULL,
  ADD COLUMN selected_digit SMALLINT;

-- Genuine trading supports ONLY these two contract types.
ALTER TABLE public.real_trades
  DROP CONSTRAINT IF EXISTS real_trades_contract_type_check,
  DROP CONSTRAINT IF EXISTS real_trades_direction_check,
  DROP CONSTRAINT IF EXISTS real_trades_contract_prediction_check;

ALTER TABLE public.real_trades
  ADD CONSTRAINT real_trades_contract_type_check
    CHECK (contract_type IN ('OVER_UNDER', 'EVEN_ODD')),

  ADD CONSTRAINT real_trades_direction_check
    CHECK (direction IN ('OVER', 'UNDER', 'EVEN', 'ODD')),

  ADD CONSTRAINT real_trades_contract_prediction_check
    CHECK (
      contract_prediction IS NULL
      OR contract_prediction IN ('OVER', 'UNDER', 'EVEN', 'ODD')
    ),

  ADD CONSTRAINT real_trades_selected_digit_check
    CHECK (
      (contract_type = 'OVER_UNDER'
        AND selected_digit BETWEEN 0 AND 9)
      OR
      (contract_type = 'EVEN_ODD'
        AND selected_digit IS NULL)
    ),

  ADD CONSTRAINT real_trades_round_indexes_check
    CHECK (
      entry_movement_index BETWEEN 1 AND 500
      AND expiry_movement_index BETWEEN entry_movement_index AND 500
      AND expiry_movement_index - entry_movement_index + 1 = expiry_seconds
    );

CREATE INDEX real_trades_round_expiry_idx
  ON public.real_trades (round_id, expiry_movement_index);

COMMIT;

BEGIN;

-- Movement indexes follow AUREVEX's animation clock,
-- not a one-movement-per-second schedule.
ALTER TABLE public.real_trades
  DROP CONSTRAINT real_trades_round_indexes_check;

ALTER TABLE public.real_trades
  ADD CONSTRAINT real_trades_round_indexes_check
  CHECK (
    entry_movement_index BETWEEN 1 AND 500
    AND expiry_movement_index >= entry_movement_index
    AND expiry_movement_index <= 500
  );

-- Genuine trades must fit within a supported round duration.
ALTER TABLE public.real_trades
  DROP CONSTRAINT real_trades_expiry_seconds_check;

ALTER TABLE public.real_trades
  ADD CONSTRAINT real_trades_expiry_seconds_check
  CHECK (expiry_seconds IN (1, 5, 10, 15, 30, 60));

COMMIT;

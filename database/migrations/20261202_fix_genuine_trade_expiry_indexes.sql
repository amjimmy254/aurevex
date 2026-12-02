BEGIN;

ALTER TABLE public.real_trades
  DROP CONSTRAINT IF EXISTS real_trades_round_indexes_check;

ALTER TABLE public.real_trades
  ADD CONSTRAINT real_trades_round_indexes_check
  CHECK (
    entry_movement_index BETWEEN 1 AND 500
    AND expiry_movement_index BETWEEN
      (entry_movement_index + 1) AND 500
  );

COMMIT;

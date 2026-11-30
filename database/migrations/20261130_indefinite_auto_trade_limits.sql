ALTER TABLE public.demo_trades
  ADD COLUMN IF NOT EXISTS auto_mode BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS stop_loss NUMERIC(12, 2),
  ADD COLUMN IF NOT EXISTS profit_target NUMERIC(12, 2);

ALTER TABLE public.demo_trades
  DROP CONSTRAINT IF EXISTS demo_trades_auto_limits_check;

ALTER TABLE public.demo_trades
  ADD CONSTRAINT demo_trades_auto_limits_check
  CHECK (
    auto_mode = FALSE
    OR (
      stop_loss IS NOT NULL
      AND stop_loss > 0
      AND profit_target IS NOT NULL
      AND profit_target > 0
    )
  );

CREATE INDEX IF NOT EXISTS demo_trades_auto_pending_idx
  ON public.demo_trades (user_id, created_at)
  WHERE status = 'PENDING' AND auto_mode = TRUE;

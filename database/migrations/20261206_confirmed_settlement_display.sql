BEGIN;

ALTER TABLE public.demo_trades
  ADD COLUMN IF NOT EXISTS last_settlement_outcome TEXT,
  ADD COLUMN IF NOT EXISTS last_settlement_digit SMALLINT,
  ADD COLUMN IF NOT EXISTS last_settlement_index BIGINT NOT NULL DEFAULT 0;

DO $constraint$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'demo_trades_last_settlement_outcome_check'
      AND conrelid = 'public.demo_trades'::regclass
  ) THEN
    ALTER TABLE public.demo_trades
      ADD CONSTRAINT demo_trades_last_settlement_outcome_check
      CHECK (
        last_settlement_outcome IS NULL
        OR last_settlement_outcome IN ('WIN', 'LOSS')
      );
  END IF;
END;
$constraint$;

CREATE INDEX IF NOT EXISTS real_trade_settlements_latest_idx
  ON public.real_trade_settlements (trade_id, settlement_index DESC);

COMMIT;

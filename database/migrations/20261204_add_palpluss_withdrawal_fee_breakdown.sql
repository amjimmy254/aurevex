-- Keep the requested recipient payout explicit for Option B.
-- Existing records are backfilled from their recorded net payout; this does not
-- change historical wallet balances, provider payout amounts, or fee values.

ALTER TABLE public.palpluss_withdrawals
  ADD COLUMN IF NOT EXISTS requested_amount_cents BIGINT;

UPDATE public.palpluss_withdrawals
SET requested_amount_cents = net_amount_cents
WHERE requested_amount_cents IS NULL;

ALTER TABLE public.palpluss_withdrawals
  ALTER COLUMN requested_amount_cents SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'palpluss_withdrawals_requested_amount_positive_check'
      AND conrelid = 'public.palpluss_withdrawals'::regclass
  ) THEN
    ALTER TABLE public.palpluss_withdrawals
      ADD CONSTRAINT palpluss_withdrawals_requested_amount_positive_check
      CHECK (requested_amount_cents > 0);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'palpluss_withdrawals_requested_matches_net_check'
      AND conrelid = 'public.palpluss_withdrawals'::regclass
  ) THEN
    ALTER TABLE public.palpluss_withdrawals
      ADD CONSTRAINT palpluss_withdrawals_requested_matches_net_check
      CHECK (requested_amount_cents = net_amount_cents);
  END IF;
END
$$;

BEGIN;

-- Option B: the requested amount is the exact recipient payout.
-- The customer is charged the payout plus the PalPluss service fee.
ALTER TABLE public.palpluss_withdrawals
  ADD COLUMN IF NOT EXISTS net_amount_cents BIGINT;

UPDATE public.palpluss_withdrawals
SET net_amount_cents = amount_cents - COALESCE(fee_cents, 0)
WHERE net_amount_cents IS NULL;

ALTER TABLE public.palpluss_withdrawals
  ALTER COLUMN net_amount_cents SET NOT NULL;

ALTER TABLE public.palpluss_withdrawals
  ADD COLUMN IF NOT EXISTS requested_amount_cents BIGINT;

-- The requested amount is the net payout amount, including for legacy rows
-- where the historical fee was zero or not recorded.
UPDATE public.palpluss_withdrawals
SET requested_amount_cents = net_amount_cents
WHERE requested_amount_cents IS NULL
   OR requested_amount_cents <> net_amount_cents;

ALTER TABLE public.palpluss_withdrawals
  ALTER COLUMN requested_amount_cents SET NOT NULL;

ALTER TABLE public.palpluss_withdrawals
  DROP CONSTRAINT IF EXISTS palpluss_withdrawals_requested_amount_check;

ALTER TABLE public.palpluss_withdrawals
  DROP CONSTRAINT IF EXISTS palpluss_withdrawals_requested_amount_positive_check;

ALTER TABLE public.palpluss_withdrawals
  DROP CONSTRAINT IF EXISTS palpluss_withdrawals_requested_matches_net_check;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'palpluss_withdrawals_fee_net_check'
      AND conrelid = 'public.palpluss_withdrawals'::regclass
  ) THEN
    ALTER TABLE public.palpluss_withdrawals
      ADD CONSTRAINT palpluss_withdrawals_fee_net_check
      CHECK (
        net_amount_cents > 0
        AND net_amount_cents <= amount_cents
        AND amount_cents = net_amount_cents + COALESCE(fee_cents, 0)
      );
  END IF;

  ALTER TABLE public.palpluss_withdrawals
    ADD CONSTRAINT palpluss_withdrawals_requested_amount_positive_check
    CHECK (requested_amount_cents > 0);

  ALTER TABLE public.palpluss_withdrawals
    ADD CONSTRAINT palpluss_withdrawals_requested_matches_net_check
    CHECK (requested_amount_cents = net_amount_cents);
END
$$;

COMMIT;

BEGIN;

ALTER TABLE public.palpluss_withdrawals
  ADD COLUMN IF NOT EXISTS net_amount_cents BIGINT;

-- Existing withdrawals were submitted at their gross amount; preserve them
-- as zero-fee legacy payouts rather than changing their provider amount.
UPDATE public.palpluss_withdrawals
SET net_amount_cents = amount_cents - COALESCE(fee_cents, 0)
WHERE net_amount_cents IS NULL;

ALTER TABLE public.palpluss_withdrawals
  ALTER COLUMN net_amount_cents SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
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
END
$$;

COMMIT;

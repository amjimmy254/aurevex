BEGIN;

ALTER TABLE public.palpluss_withdrawals
  ADD COLUMN IF NOT EXISTS requested_amount_cents BIGINT;

-- Existing records used their full gross amount as the requested amount.
UPDATE public.palpluss_withdrawals
SET requested_amount_cents = amount_cents
WHERE requested_amount_cents IS NULL;

ALTER TABLE public.palpluss_withdrawals
  ALTER COLUMN requested_amount_cents SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'palpluss_withdrawals_requested_amount_check'
      AND conrelid = 'public.palpluss_withdrawals'::regclass
  ) THEN
    ALTER TABLE public.palpluss_withdrawals
      ADD CONSTRAINT palpluss_withdrawals_requested_amount_check
      CHECK (requested_amount_cents >= amount_cents);
  END IF;
END
$$;

COMMIT;

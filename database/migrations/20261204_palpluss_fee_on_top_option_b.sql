BEGIN;

-- Option B: the requested amount is the exact recipient payout.
-- The customer's total debit is the payout plus the PalPluss fee.
-- Remove the old budget constraint, which required the entered amount
-- to be greater than or equal to the actual payout-plus-fee debit.
ALTER TABLE public.palpluss_withdrawals
  DROP CONSTRAINT IF EXISTS palpluss_withdrawals_requested_amount_check;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'palpluss_withdrawals_requested_amount_positive_check'
      AND conrelid = 'public.palpluss_withdrawals'::regclass
  ) THEN
    ALTER TABLE public.palpluss_withdrawals
      ADD CONSTRAINT palpluss_withdrawals_requested_amount_positive_check
      CHECK (requested_amount_cents > 0);
  END IF;
END
$$;

COMMIT;

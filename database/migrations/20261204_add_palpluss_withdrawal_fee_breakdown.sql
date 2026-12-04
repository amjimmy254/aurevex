-- Persist the Option B withdrawal breakdown without rewriting legacy records.
-- amount_cents is the total amount reserved from the customer's wallet.
-- net_amount_cents is the exact amount sent to the customer's M-Pesa number.
-- fee_cents is the tiered fee charged on top of the requested payout.
-- requested_amount_cents preserves the amount entered by the customer.

ALTER TABLE public.palpluss_withdrawals
  ADD COLUMN IF NOT EXISTS net_amount_cents BIGINT,
  ADD COLUMN IF NOT EXISTS requested_amount_cents BIGINT;

ALTER TABLE public.palpluss_withdrawals
  ADD CONSTRAINT palpluss_withdrawals_net_amount_cents_check
    CHECK (net_amount_cents IS NULL OR net_amount_cents >= 1000),
  ADD CONSTRAINT palpluss_withdrawals_requested_amount_cents_check
    CHECK (requested_amount_cents IS NULL OR requested_amount_cents >= 1000);

-- Keep existing fee_cents nullable: historical rows do not reliably record
-- whether a provider fee was included, so their financial history is not guessed.

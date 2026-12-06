-- AUREVEX referral attribution and commission ledger.
ALTER TABLE public.app_users
  ADD COLUMN IF NOT EXISTS referral_code text,
  ADD COLUMN IF NOT EXISTS referred_by uuid;

UPDATE public.app_users
SET referral_code = 'AUR' || upper(substr(replace(id::text, '-', ''), 1, 10))
WHERE referral_code IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS app_users_referral_code_key
  ON public.app_users (referral_code);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'app_users_referred_by_fkey'
  ) THEN
    ALTER TABLE public.app_users
      ADD CONSTRAINT app_users_referred_by_fkey
      FOREIGN KEY (referred_by) REFERENCES public.app_users(id) ON DELETE RESTRICT;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS app_users_referred_by_idx
  ON public.app_users (referred_by);

CREATE TABLE IF NOT EXISTS public.referral_commissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  referrer_user_id uuid NOT NULL REFERENCES public.app_users(id) ON DELETE RESTRICT,
  referred_user_id uuid NOT NULL REFERENCES public.app_users(id) ON DELETE RESTRICT,
  source_reference text NOT NULL UNIQUE,
  eligible_platform_revenue numeric(18,2) NOT NULL CHECK (eligible_platform_revenue > 0),
  commission_rate numeric(5,4) NOT NULL DEFAULT 0.1000 CHECK (commission_rate = 0.1000),
  commission_amount numeric(18,2) NOT NULL CHECK (commission_amount >= 0),
  currency text NOT NULL DEFAULT 'KES' CHECK (currency = 'KES'),
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','APPROVED','PAID','VOID')),
  earning_date date NOT NULL DEFAULT CURRENT_DATE,
  created_at timestamptz NOT NULL DEFAULT now(),
  paid_at timestamptz,
  CHECK (referrer_user_id <> referred_user_id)
);

CREATE INDEX IF NOT EXISTS referral_commissions_referrer_date_idx
  ON public.referral_commissions (referrer_user_id, earning_date DESC);

CREATE INDEX IF NOT EXISTS referral_commissions_referred_idx
  ON public.referral_commissions (referred_user_id);

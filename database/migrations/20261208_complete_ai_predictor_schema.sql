CREATE TABLE IF NOT EXISTS public.ai_predictor_payments (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES public.app_users(id) ON DELETE CASCADE,
  reference VARCHAR(12) NOT NULL UNIQUE,
  phone_number TEXT NOT NULL,
  amount_kes NUMERIC(12,2) NOT NULL CHECK (amount_kes > 0),
  status TEXT NOT NULL CHECK (status IN ('PENDING','SUCCEEDED','FAILED')),
  idempotency_key TEXT NOT NULL UNIQUE,
  provider_transaction_id TEXT UNIQUE,
  mpesa_receipt TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  access_days INTEGER NOT NULL DEFAULT 7,
  plan TEXT NOT NULL DEFAULT 'weekly',
  CONSTRAINT ai_predictor_payments_access_days_check CHECK (access_days IN (7, 30)),
  CONSTRAINT ai_predictor_payments_plan_check CHECK (plan IN ('weekly', 'monthly'))
);

ALTER TABLE public.ai_predictor_payments
  ADD COLUMN IF NOT EXISTS access_days INTEGER NOT NULL DEFAULT 7,
  ADD COLUMN IF NOT EXISTS plan TEXT NOT NULL DEFAULT 'weekly';

ALTER TABLE public.ai_predictor_payments
  DROP CONSTRAINT IF EXISTS ai_predictor_payments_access_days_check;
ALTER TABLE public.ai_predictor_payments
  ADD CONSTRAINT ai_predictor_payments_access_days_check
  CHECK (access_days IN (7, 30));

ALTER TABLE public.ai_predictor_payments
  DROP CONSTRAINT IF EXISTS ai_predictor_payments_plan_check;
ALTER TABLE public.ai_predictor_payments
  ADD CONSTRAINT ai_predictor_payments_plan_check
  CHECK (plan IN ('weekly', 'monthly'));

CREATE INDEX IF NOT EXISTS ai_predictor_payments_user_created_idx
  ON public.ai_predictor_payments(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.ai_predictor_subscriptions (
  user_id UUID PRIMARY KEY REFERENCES public.app_users(id) ON DELETE CASCADE,
  starts_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  last_payment_id UUID NOT NULL REFERENCES public.ai_predictor_payments(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT ai_predictor_subscriptions_dates_check CHECK (expires_at > starts_at)
);
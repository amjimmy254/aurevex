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
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS ai_predictor_payments_user_created_idx
  ON public.ai_predictor_payments(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.ai_predictor_subscriptions (
  user_id UUID PRIMARY KEY REFERENCES public.app_users(id) ON DELETE CASCADE,
  starts_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  last_payment_id UUID NOT NULL REFERENCES public.ai_predictor_payments(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (expires_at > starts_at)
);

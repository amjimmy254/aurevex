CREATE TABLE IF NOT EXISTS public.ai_predictor_stk_smoke_tests (
  user_id UUID PRIMARY KEY REFERENCES public.app_users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING', 'SENT', 'UNKNOWN', 'FAILED')),
  provider_transaction_id UUID,
  provider_status TEXT,
  requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

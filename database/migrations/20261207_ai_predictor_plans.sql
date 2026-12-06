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

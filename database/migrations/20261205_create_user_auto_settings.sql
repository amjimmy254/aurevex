CREATE TABLE IF NOT EXISTS public.user_auto_settings (
  user_id uuid PRIMARY KEY REFERENCES public.app_users(id) ON DELETE CASCADE,
  stop_loss numeric(12, 2) NOT NULL DEFAULT 999
    CHECK (stop_loss >= 1 AND stop_loss <= 1000000),
  profit_target numeric(12, 2) NOT NULL DEFAULT 100
    CHECK (profit_target >= 1 AND profit_target <= 1000000),
  multiplier smallint NOT NULL DEFAULT 2
    CHECK (multiplier BETWEEN 2 AND 10),
  updated_at timestamptz NOT NULL DEFAULT now()
);

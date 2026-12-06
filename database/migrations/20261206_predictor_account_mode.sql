CREATE TABLE IF NOT EXISTS public.user_account_modes (
  user_id UUID PRIMARY KEY REFERENCES public.app_users(id) ON DELETE CASCADE,
  selected_mode TEXT NOT NULL DEFAULT 'REAL'
    CHECK (selected_mode IN ('REAL', 'DEMO')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS user_account_modes_selected_mode_idx
  ON public.user_account_modes (selected_mode);

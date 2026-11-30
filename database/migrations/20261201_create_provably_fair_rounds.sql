BEGIN;

CREATE TABLE IF NOT EXISTS public.market_rounds (
  id UUID PRIMARY KEY,
  asset TEXT NOT NULL,
  algorithm_version TEXT NOT NULL,
  commitment CHAR(64) NOT NULL,
  encrypted_server_seed TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'COMMITTED',
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  revealed_server_seed CHAR(64),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revealed_at TIMESTAMPTZ,

  CONSTRAINT market_rounds_commitment_format
    CHECK (commitment ~ '^[0-9a-f]{64}$'),

  CONSTRAINT market_rounds_seed_format
    CHECK (
      revealed_server_seed IS NULL
      OR revealed_server_seed ~ '^[0-9a-f]{64}$'
    ),

  CONSTRAINT market_rounds_status_check
    CHECK (status IN ('COMMITTED', 'ACTIVE', 'SETTLED', 'CANCELLED')),

  CONSTRAINT market_rounds_time_check
    CHECK (ends_at > starts_at)
);

CREATE INDEX IF NOT EXISTS market_rounds_asset_start_idx
  ON public.market_rounds (asset, starts_at DESC);

CREATE INDEX IF NOT EXISTS market_rounds_status_end_idx
  ON public.market_rounds (status, ends_at);

COMMIT;

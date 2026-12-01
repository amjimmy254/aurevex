BEGIN;

-- Track one shared animation clock for all viewers.
CREATE TABLE IF NOT EXISTS public.market_animation_clock (
  clock_id SMALLINT PRIMARY KEY CHECK (clock_id = 1),
  epoch_started_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.market_animation_clock (
  clock_id,
  epoch_started_at
)
VALUES (1, NOW())
ON CONFLICT (clock_id) DO NOTHING;

-- Track actual progress for every 500-movement round.
ALTER TABLE public.market_rounds
  ADD COLUMN IF NOT EXISTS movement_count
  INTEGER NOT NULL DEFAULT 0
  CHECK (movement_count BETWEEN 0 AND 500);

-- Record each animation movement exactly once per round.
CREATE TABLE IF NOT EXISTS public.market_round_movements (
  round_id UUID NOT NULL
    REFERENCES public.market_rounds(id) ON DELETE CASCADE,

  movement_index INTEGER NOT NULL
    CHECK (movement_index BETWEEN 1 AND 500),

  animation_tick_index BIGINT NOT NULL
    CHECK (animation_tick_index >= 1),

  digit SMALLINT NOT NULL
    CHECK (digit BETWEEN 0 AND 9),

  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  PRIMARY KEY (round_id, movement_index),

  UNIQUE (round_id, animation_tick_index)
);

CREATE INDEX IF NOT EXISTS market_round_movements_recorded_idx
  ON public.market_round_movements (round_id, recorded_at);

COMMIT;

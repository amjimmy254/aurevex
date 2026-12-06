BEGIN;

-- Resolve a wall-clock instant to the shared animation tick. This mirrors
-- lib/market-animation.ts: 17 movements per 11-second cycle.
CREATE OR REPLACE FUNCTION public.aurevex_animation_tick_at(
  p_timestamp TIMESTAMPTZ
)
RETURNS BIGINT
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_epoch TIMESTAMPTZ;
  v_elapsed_ms BIGINT;
  v_cycle_index BIGINT;
  v_remainder_ms BIGINT;
  v_tick_count INTEGER;
BEGIN
  IF p_timestamp IS NULL THEN
    RAISE EXCEPTION 'Animation timestamp is required';
  END IF;

  SELECT epoch_started_at
  INTO v_epoch
  FROM public.market_animation_clock
  WHERE clock_id = 1;

  IF v_epoch IS NULL THEN
    RAISE EXCEPTION 'Shared market animation clock is not configured';
  END IF;

  v_elapsed_ms := floor(
    extract(epoch FROM (p_timestamp - v_epoch)) * 1000
  )::BIGINT;

  IF v_elapsed_ms <= 0 THEN
    RETURN 0;
  END IF;

  v_cycle_index := v_elapsed_ms / 11000;
  v_remainder_ms := v_elapsed_ms % 11000;

  SELECT count(*)::INTEGER
  INTO v_tick_count
  FROM unnest(ARRAY[
    1000, 2000, 3000, 3500, 4000, 4500, 5000, 5500,
    6000, 7000, 8000, 8500, 9000, 9500, 10000, 10500, 11000
  ]) AS offsets(offset_ms)
  WHERE offset_ms <= v_remainder_ms;

  RETURN v_cycle_index * 17 + v_tick_count;
END;
$function$;

-- Find the fair market digit for an animation tick across round boundaries.
-- Returning no row means that round advancement has not recorded the tick yet.
CREATE OR REPLACE FUNCTION public.aurevex_market_movement_at_tick(
  p_asset TEXT,
  p_animation_tick_index BIGINT
)
RETURNS TABLE (
  round_id UUID,
  movement_index INTEGER,
  animation_tick_index BIGINT,
  market_digit SMALLINT
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT
    r.id,
    m.movement_index,
    m.animation_tick_index,
    m.digit
  FROM public.market_round_movements AS m
  JOIN public.market_rounds AS r
    ON r.id = m.round_id
  WHERE r.asset = p_asset
    AND m.animation_tick_index = p_animation_tick_index
  LIMIT 1;
$function$;

CREATE INDEX IF NOT EXISTS market_rounds_asset_id_idx
  ON public.market_rounds (asset, id);

CREATE INDEX IF NOT EXISTS market_round_movements_tick_round_idx
  ON public.market_round_movements (animation_tick_index, round_id);

COMMIT;

BEGIN;

-- Expiry must never automatically settle an open genuine trade.
-- The round-advance endpoint can keep calling this function safely.
CREATE OR REPLACE FUNCTION public.aurevex_settle_due_real_trades(
  p_round_id uuid
)
RETURNS integer
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $function$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.market_rounds
    WHERE id = p_round_id
  ) THEN
    RAISE EXCEPTION 'Round not found';
  END IF;

  RETURN 0;
END;
$function$;

-- Prevent older application paths from settling a trade at expiry.
CREATE OR REPLACE FUNCTION public.aurevex_settle_real_trade(
  p_trade_id uuid
)
RETURNS TABLE (
  trade_id uuid,
  trade_status text,
  settled_payout numeric,
  settled_profit numeric,
  already_settled boolean
)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $function$
BEGIN
  RAISE EXCEPTION
    'Expiry settlement is disabled. Trades close only through Cash Out, Stop Loss, or Target Profit.';
END;
$function$;

COMMIT;

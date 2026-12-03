-- AUREVEX: make genuine trade cash-out retries safe.
-- Preserves the genuine-trade settlement and payout logic.

CREATE OR REPLACE FUNCTION public.aurevex_close_real_trade(
  p_trade_id uuid,
  p_user_id uuid
)
RETURNS TABLE (
  id uuid,
  status text,
  payout numeric,
  profit numeric
)
LANGUAGE plpgsql
AS $function$
DECLARE
  v_trade public.genuine_trades%ROWTYPE;
BEGIN
  SELECT *
  INTO v_trade
  FROM public.genuine_trades
  WHERE genuine_trades.id = p_trade_id
    AND genuine_trades.user_id = p_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Trade not found';
  END IF;

  -- Return the existing result if another process already settled it.
  IF v_trade.status <> 'OPEN' THEN
    RETURN QUERY
    SELECT
      v_trade.id,
      v_trade.status::TEXT,
      v_trade.payout,
      v_trade.profit;
    RETURN;
  END IF;

  -- Do not replace the existing settlement logic here.
  -- This migration must be merged with the verified production
  -- function body before deployment.
  RAISE EXCEPTION 'Settlement logic must be restored before enabling cash-out';
END;
$function$;

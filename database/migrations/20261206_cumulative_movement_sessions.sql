BEGIN;

ALTER TABLE public.demo_trades
  ADD COLUMN IF NOT EXISTS processed_movement_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_processed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS close_reason TEXT;

ALTER TABLE public.demo_trades
  DROP CONSTRAINT IF EXISTS demo_trades_close_reason_check;

ALTER TABLE public.demo_trades
  ADD CONSTRAINT demo_trades_close_reason_check
  CHECK (
    close_reason IS NULL
    OR close_reason IN (
      'MANUAL_CASH_OUT',
      'PROFIT_TARGET',
      'STOP_LOSS',
      'ZERO_BALANCE'
    )
  );

CREATE OR REPLACE FUNCTION public.aurevex_close_real_trade(
  p_trade_id UUID,
  p_exit_round_id UUID,
  p_exit_movement_index INTEGER,
  p_close_reason TEXT
)
RETURNS TABLE (
  trade_id UUID,
  trade_status TEXT,
  payout_amount NUMERIC,
  net_profit NUMERIC
)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_trade public.real_trades%ROWTYPE;
  v_round public.market_rounds%ROWTYPE;
  v_wallet public.real_funds_wallets%ROWTYPE;
  v_digit SMALLINT;
  v_exposure NUMERIC(18,2);
  v_reference TEXT;
BEGIN
  IF p_close_reason IS DISTINCT FROM 'MANUAL_CASH_OUT' THEN
    RAISE EXCEPTION 'Only manual session cash-out is handled by this function';
  END IF;

  SELECT *
  INTO v_round
  FROM public.market_rounds
  WHERE id = p_exit_round_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Cash-out market round was not found';
  END IF;

  SELECT *
  INTO v_trade
  FROM public.real_trades
  WHERE id = p_trade_id
  FOR UPDATE;

  IF NOT FOUND OR v_trade.status <> 'OPEN' THEN
    RAISE EXCEPTION 'Trade is not open';
  END IF;

  IF v_round.asset <> v_trade.asset THEN
    RAISE EXCEPTION 'Cash-out market does not match the trade asset';
  END IF;

  IF p_exit_movement_index IS NULL
     OR p_exit_movement_index < 1
     OR p_exit_movement_index > v_round.movement_count THEN
    RAISE EXCEPTION 'Cash-out movement is unavailable';
  END IF;

  IF v_trade.last_checked_round_id IS NOT NULL THEN
    IF p_exit_round_id <> v_trade.last_checked_round_id
       OR p_exit_movement_index <> v_trade.last_checked_movement_index THEN
      RAISE EXCEPTION 'Cash-out must use the latest settled session movement';
    END IF;
  ELSIF p_exit_round_id <> v_trade.round_id
     OR p_exit_movement_index <> v_trade.entry_movement_index THEN
    RAISE EXCEPTION 'Trade has no recorded session movement after entry';
  END IF;

  SELECT digit
  INTO v_digit
  FROM public.market_round_movements
  WHERE round_id = p_exit_round_id
    AND movement_index = p_exit_movement_index;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Cash-out digit is unavailable';
  END IF;

  v_exposure := round(
    v_trade.amount * COALESCE(v_trade.risk_multiplier, 1),
    2
  );

  SELECT *
  INTO v_wallet
  FROM public.real_funds_wallets
  WHERE id = v_trade.wallet_id
    AND user_id = v_trade.user_id
    AND currency = v_trade.currency
  FOR UPDATE;

  IF NOT FOUND OR v_wallet.reserved_balance < v_exposure THEN
    RAISE EXCEPTION 'The current session stake reserve is invalid';
  END IF;

  -- Every completed movement has already changed the wallet and session P/L.
  -- Cash Out only releases the unplayed stake reserved for the next movement.
  UPDATE public.real_funds_wallets
  SET available_balance = available_balance + v_exposure,
      reserved_balance = reserved_balance - v_exposure,
      updated_at = NOW()
  WHERE id = v_trade.wallet_id
    AND user_id = v_trade.user_id;

  v_reference := 'aurevex-session-cashout:' || v_trade.id::text;

  UPDATE public.real_trades
  SET status = 'CASHED_OUT',
      exit_round_id = p_exit_round_id,
      exit_movement_index = p_exit_movement_index,
      expiry_digit = v_digit,
      close_reason = 'MANUAL_CASH_OUT',
      settlement_reference = v_reference,
      settled_at = NOW(),
      updated_at = NOW()
  WHERE id = v_trade.id
    AND status = 'OPEN';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Trade could not be closed';
  END IF;

  RETURN QUERY
  SELECT
    v_trade.id,
    'CASHED_OUT'::TEXT,
    0::NUMERIC,
    COALESCE(v_trade.profit, 0);
END;
$function$;

COMMIT;

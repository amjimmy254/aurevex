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
  v_reference TEXT;
BEGIN
  IF p_close_reason <> 'MANUAL_CASH_OUT' THEN
    RAISE EXCEPTION 'Only manual session cash-out is supported here';
  END IF;

  SELECT *
  INTO v_round
  FROM public.market_rounds
  WHERE id = p_exit_round_id
    AND status = 'ACTIVE'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Exit market round is not active';
  END IF;

  IF p_exit_movement_index IS NULL
     OR p_exit_movement_index <> v_round.movement_count THEN
    RAISE EXCEPTION 'Market movement changed; refresh and retry';
  END IF;

  -- Process any recorded movements before closing the session.
  PERFORM public.aurevex_settle_due_real_trades(p_exit_round_id);

  SELECT *
  INTO v_trade
  FROM public.real_trades
  WHERE id = p_trade_id
  FOR UPDATE;

  IF NOT FOUND OR v_trade.status <> 'OPEN' THEN
    RAISE EXCEPTION 'Trade is no longer open';
  END IF;

  IF v_trade.asset <> v_round.asset THEN
    RAISE EXCEPTION 'Exit round asset does not match trade';
  END IF;

  SELECT *
  INTO v_wallet
  FROM public.real_funds_wallets
  WHERE id = v_trade.wallet_id
    AND user_id = v_trade.user_id
    AND currency = v_trade.currency
  FOR UPDATE;

  IF NOT FOUND
     OR v_wallet.reserved_balance < v_trade.amount THEN
    RAISE EXCEPTION 'Session stake reservation is invalid';
  END IF;

  v_reference :=
    'aurevex-session-cashout:' || v_trade.id::text;

  -- Release the unused next-movement stake.
  UPDATE public.real_funds_wallets
  SET
    reserved_balance = reserved_balance - v_trade.amount,
    available_balance = available_balance + v_trade.amount,
    updated_at = NOW()
  WHERE id = v_trade.wallet_id
    AND user_id = v_trade.user_id;

  -- Record the release for audit and reconciliation.
  INSERT INTO public.real_funds_transactions (
    user_id,
    wallet_id,
    transaction_type,
    status,
    amount,
    currency,
    source_reference,
    idempotency_key,
    metadata
  )
  VALUES (
    v_trade.user_id,
    v_trade.wallet_id,
    'TRADE_REFUND',
    'SUCCEEDED',
    v_trade.amount,
    v_trade.currency,
    v_reference,
    v_reference,
    jsonb_build_object(
      'tradeId', v_trade.id,
      'reason', 'MANUAL_CASH_OUT',
      'type', 'UNUSED_SESSION_STAKE_RELEASE'
    )
  );

  UPDATE public.real_trades
  SET
    status = 'CASHED_OUT',
    close_reason = 'MANUAL_CASH_OUT',
    exit_round_id = COALESCE(last_checked_round_id, round_id),
    exit_movement_index = COALESCE(
      last_checked_movement_index,
      entry_movement_index
    ),
    settlement_reference = v_reference,
    settled_at = NOW(),
    updated_at = NOW()
  WHERE id = v_trade.id
    AND status = 'OPEN';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Session could not be closed';
  END IF;

  RETURN QUERY
  SELECT
    v_trade.id,
    'CASHED_OUT'::TEXT,
    v_trade.payout,
    v_trade.profit;
END;
$function$;
COMMIT;

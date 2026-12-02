BEGIN;

CREATE OR REPLACE FUNCTION public.aurevex_cashout_real_trade(
  p_trade_id uuid,
  p_exit_movement_index integer,
  p_cashout_amount numeric
)
RETURNS TABLE (
  trade_id uuid,
  trade_status text,
  cashout_amount numeric,
  net_profit numeric
)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_trade public.real_trades%ROWTYPE;
  v_wallet public.real_funds_wallets%ROWTYPE;
  v_exit_digit smallint;
  v_reference text;
  v_inserted_id uuid;
  v_profit numeric(18,2);
BEGIN
  SELECT *
  INTO v_trade
  FROM public.real_trades
  WHERE id = p_trade_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Trade not found';
  END IF;

  IF v_trade.status <> 'OPEN' THEN
    RAISE EXCEPTION 'Trade is no longer open';
  END IF;

  IF p_exit_movement_index <= v_trade.entry_movement_index
     OR p_exit_movement_index >= v_trade.expiry_movement_index THEN
    RAISE EXCEPTION 'Cash-out is only available before expiry';
  END IF;

  IF p_cashout_amount IS NULL
     OR p_cashout_amount < 0
     OR p_cashout_amount > round(v_trade.amount * v_trade.multiplier, 2) THEN
    RAISE EXCEPTION 'Invalid cash-out amount';
  END IF;

  SELECT digit
  INTO v_exit_digit
  FROM public.market_round_movements
  WHERE round_id = v_trade.round_id
    AND movement_index = p_exit_movement_index;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Exit movement is unavailable';
  END IF;

  SELECT *
  INTO v_wallet
  FROM public.real_funds_wallets
  WHERE id = v_trade.wallet_id
    AND user_id = v_trade.user_id
    AND currency = v_trade.currency
  FOR UPDATE;

  IF NOT FOUND OR v_wallet.reserved_balance < v_trade.amount THEN
    RAISE EXCEPTION 'Genuine wallet reservation is invalid';
  END IF;

  v_reference := 'aurevex-genuine-cashout:' || v_trade.id::text;
  v_profit := round(p_cashout_amount - v_trade.amount, 2);

  IF p_cashout_amount > 0 THEN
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
      'TRADE_PAYOUT',
      'SUCCEEDED',
      p_cashout_amount,
      v_trade.currency,
      v_reference,
      v_reference,
      jsonb_build_object(
        'tradeId', v_trade.id,
        'roundId', v_trade.round_id,
        'exitMovementIndex', p_exit_movement_index,
        'exitDigit', v_exit_digit,
        'closeReason', 'MANUAL_CASH_OUT'
      )
    )
    ON CONFLICT (idempotency_key) DO NOTHING
    RETURNING id INTO v_inserted_id;

    IF v_inserted_id IS NULL THEN
      RAISE EXCEPTION 'Cash-out idempotency conflict';
    END IF;
  END IF;

  UPDATE public.real_funds_wallets
  SET available_balance = available_balance + p_cashout_amount,
      reserved_balance = reserved_balance - v_trade.amount,
      updated_at = now()
  WHERE id = v_trade.wallet_id
    AND user_id = v_trade.user_id;

  UPDATE public.real_trades
  SET status = 'CASHED_OUT',
      payout = p_cashout_amount,
      profit = v_profit,
      exit_round_id = v_trade.round_id,
      exit_movement_index = p_exit_movement_index,
      expiry_digit = v_exit_digit,
      close_reason = 'MANUAL_CASH_OUT',
      settlement_reference = v_reference,
      settled_at = now(),
      updated_at = now()
  WHERE id = v_trade.id
    AND status = 'OPEN';

  RETURN QUERY
  SELECT v_trade.id, 'CASHED_OUT'::text,
         p_cashout_amount, v_profit;
END;
$function$;

REVOKE ALL ON FUNCTION public.aurevex_cashout_real_trade(uuid, integer, numeric)
FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.aurevex_cashout_real_trade(uuid, integer, numeric)
TO neondb_owner;

COMMIT;

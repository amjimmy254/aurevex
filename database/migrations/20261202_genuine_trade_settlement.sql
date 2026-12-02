CREATE OR REPLACE FUNCTION public.aurevex_settle_real_trade(p_trade_id uuid)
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
AS $$
DECLARE
  v_trade public.real_trades%ROWTYPE;
  v_digit smallint;
  v_status text;
  v_payout numeric(18,2);
  v_profit numeric(18,2);
  v_wallet public.real_funds_wallets%ROWTYPE;
  v_ledger_type text;
  v_settlement_ref text;
  v_inserted_id uuid;
BEGIN
  SELECT * INTO v_trade
  FROM public.real_trades
  WHERE id = p_trade_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Trade not found';
  END IF;

  IF v_trade.status <> 'OPEN' THEN
    RETURN QUERY
    SELECT v_trade.id, v_trade.status::text,
           v_trade.payout, v_trade.profit, true;
    RETURN;
  END IF;

  IF v_trade.expiry_movement_index IS NULL THEN
    RAISE EXCEPTION 'Trade has no scheduled expiry movement';
  END IF;

  SELECT digit INTO v_digit
  FROM public.market_round_movements
  WHERE round_id = v_trade.round_id
    AND movement_index = v_trade.expiry_movement_index;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Expiry movement not recorded';
  END IF;

  IF v_trade.contract_type = 'EVEN_ODD' THEN
    IF (v_trade.direction = 'EVEN' AND mod(v_digit, 2) = 0)
       OR (v_trade.direction = 'ODD' AND mod(v_digit, 2) = 1) THEN
      v_status := 'WON';
    ELSE
      v_status := 'LOST';
    END IF;
  ELSIF v_trade.contract_type = 'OVER_UNDER' THEN
    IF v_trade.selected_digit IS NULL THEN
      RAISE EXCEPTION 'Missing selected digit';
    END IF;

    IF v_digit = v_trade.selected_digit THEN
      v_status := 'DRAW';
    ELSIF (v_trade.direction = 'OVER' AND v_digit > v_trade.selected_digit)
       OR (v_trade.direction = 'UNDER' AND v_digit < v_trade.selected_digit) THEN
      v_status := 'WON';
    ELSE
      v_status := 'LOST';
    END IF;
  ELSE
    RAISE EXCEPTION 'Unsupported contract type';
  END IF;

  v_payout := CASE
    WHEN v_status = 'WON' THEN round(v_trade.amount * v_trade.multiplier, 2)
    WHEN v_status = 'DRAW' THEN round(v_trade.amount, 2)
    ELSE 0
  END;

  v_profit := round(v_payout - v_trade.amount, 2);
  v_settlement_ref := 'aurevex-trade-settlement:' || v_trade.id::text;

  SELECT * INTO v_wallet
  FROM public.real_funds_wallets
  WHERE id = v_trade.wallet_id
    AND user_id = v_trade.user_id
    AND currency = v_trade.currency
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Genuine wallet not found';
  END IF;

  IF v_wallet.reserved_balance < v_trade.amount THEN
    RAISE EXCEPTION 'Reserved balance is insufficient for settlement';
  END IF;

  IF v_payout > 0 THEN
    v_ledger_type := CASE
      WHEN v_status = 'DRAW' THEN 'TRADE_REFUND'
      ELSE 'TRADE_PAYOUT'
    END;

    INSERT INTO public.real_funds_transactions (
      user_id, wallet_id, transaction_type, status,
      amount, currency, source_reference, idempotency_key, metadata
    )
    VALUES (
      v_trade.user_id, v_trade.wallet_id, v_ledger_type, 'SUCCEEDED',
      v_payout, v_trade.currency, v_settlement_ref, v_settlement_ref,
      jsonb_build_object(
        'tradeId', v_trade.id,
        'roundId', v_trade.round_id,
        'expiryMovementIndex', v_trade.expiry_movement_index,
        'expiryDigit', v_digit,
        'tradeStatus', v_status,
        'multiplier', v_trade.multiplier
      )
    )
    ON CONFLICT (idempotency_key) DO NOTHING
    RETURNING id INTO v_inserted_id;

    IF v_inserted_id IS NULL THEN
      RAISE EXCEPTION 'Settlement idempotency conflict';
    END IF;
  END IF;

  UPDATE public.real_funds_wallets
  SET available_balance = available_balance + v_payout,
      reserved_balance = reserved_balance - v_trade.amount,
      updated_at = now()
  WHERE id = v_trade.wallet_id
    AND user_id = v_trade.user_id;

  UPDATE public.real_trades
  SET status = v_status,
      expiry_digit = v_digit,
      payout = v_payout,
      profit = v_profit,
      settlement_reference = v_settlement_ref,
      settled_at = now(),
      updated_at = now()
  WHERE id = v_trade.id
    AND status = 'OPEN';

  RETURN QUERY
  SELECT v_trade.id, v_status, v_payout, v_profit, false;
END;
$$;

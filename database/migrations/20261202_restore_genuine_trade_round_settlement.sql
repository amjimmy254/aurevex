BEGIN;

-- Track the last market movement processed for each open genuine trade.
ALTER TABLE public.real_trades
  ADD COLUMN last_checked_round_id UUID
    REFERENCES public.market_rounds(id) ON DELETE RESTRICT,
  ADD COLUMN last_checked_movement_index INTEGER;

ALTER TABLE public.real_trades
  ADD CONSTRAINT real_trades_last_checked_pair_check
    CHECK (
      (
        last_checked_round_id IS NULL
        AND last_checked_movement_index IS NULL
      )
      OR
      (
        last_checked_round_id IS NOT NULL
        AND last_checked_movement_index BETWEEN 1 AND 500
      )
    );

CREATE INDEX IF NOT EXISTS real_trades_last_checked_round_idx
  ON public.real_trades (last_checked_round_id, last_checked_movement_index);

-- The application opens genuine trades at a fixed 1.95 multiplier.
ALTER TABLE public.real_trades
  ALTER COLUMN multiplier SET DEFAULT 1.95;

ALTER TABLE public.real_trades
  ADD CONSTRAINT real_trades_multiplier_fixed_check
  CHECK (multiplier = 1.95);


-- Close one genuine trade using a recorded market movement.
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
v_recorded_at TIMESTAMPTZ;
  v_winning BOOLEAN;
  v_payout NUMERIC(18,2);
  v_profit NUMERIC(18,2);
  v_reference TEXT;
  v_inserted_id UUID;
  v_status TEXT;
BEGIN
  IF p_close_reason IS NULL
     OR p_close_reason NOT IN (
       'MANUAL_CASH_OUT',
       'PROFIT_TARGET',
       'STOP_LOSS'
     ) THEN
    RAISE EXCEPTION 'Unsupported genuine trade close reason';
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

  IF v_round.asset <> v_trade.asset THEN
    RAISE EXCEPTION 'Exit round asset does not match trade';
  END IF;

  IF p_exit_movement_index IS NULL
     OR p_exit_movement_index < 1
     OR p_exit_movement_index > v_round.movement_count THEN
    RAISE EXCEPTION 'Exit movement is unavailable';
  END IF;

  IF p_close_reason = 'MANUAL_CASH_OUT'
     AND p_exit_movement_index <> v_round.movement_count THEN
    RAISE EXCEPTION 'Market movement changed; refresh and retry';
  END IF;

  IF v_trade.round_id = p_exit_round_id
     AND p_exit_movement_index <= v_trade.entry_movement_index THEN
    RAISE EXCEPTION 'Cash Out requires a movement after entry';
  END IF;

 SELECT digit, recorded_at
  INTO v_digit, v_recorded_at
  FROM public.market_round_movements
  WHERE round_id = p_exit_round_id
    AND movement_index = p_exit_movement_index;

  IF NOT FOUND
     OR v_recorded_at <= v_trade.created_at THEN
    RAISE EXCEPTION 'Exit movement is unavailable or predates trade entry';
  END IF;

  IF v_trade.contract_type = 'OVER_UNDER' THEN
    v_winning := CASE
      WHEN v_trade.direction = 'OVER'
        THEN v_digit > v_trade.selected_digit
      WHEN v_trade.direction = 'UNDER'
        THEN v_digit < v_trade.selected_digit
      ELSE FALSE
    END;
  ELSIF v_trade.contract_type = 'EVEN_ODD' THEN
    v_winning := CASE
      WHEN v_trade.direction = 'EVEN'
        THEN mod(v_digit, 2) = 0
      WHEN v_trade.direction = 'ODD'
        THEN mod(v_digit, 2) = 1
      ELSE FALSE
    END;
  ELSE
    RAISE EXCEPTION 'Unsupported genuine contract type';
  END IF;

  v_payout := CASE
    WHEN v_winning THEN round(v_trade.amount * 1.95, 2)
    ELSE 0
  END;

  v_profit := round(v_payout - v_trade.amount, 2);

  v_reference :=
    'aurevex-genuine-settlement:' || v_trade.id::text;

  v_status := CASE
    WHEN p_close_reason = 'MANUAL_CASH_OUT' THEN 'CASHED_OUT'
    WHEN p_close_reason = 'PROFIT_TARGET' THEN 'WON'
    ELSE 'LOST'
  END;

  SELECT *
  INTO v_wallet
  FROM public.real_funds_wallets
  WHERE id = v_trade.wallet_id
    AND user_id = v_trade.user_id
    AND currency = v_trade.currency
  FOR UPDATE;

  IF NOT FOUND
     OR v_wallet.reserved_balance < v_trade.amount THEN
    RAISE EXCEPTION 'Genuine wallet reservation is invalid';
  END IF;

  IF v_payout > 0 THEN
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
      v_payout,
      v_trade.currency,
      v_reference,
      v_reference,
      jsonb_build_object(
        'tradeId', v_trade.id,
        'entryRoundId', v_trade.round_id,
        'exitRoundId', p_exit_round_id,
        'exitMovementIndex', p_exit_movement_index,
        'exitDigit', v_digit,
        'closeReason', p_close_reason,
        'multiplier', 1.95
      )
    )
    ON CONFLICT (idempotency_key) DO NOTHING
    RETURNING id INTO v_inserted_id;

    IF v_inserted_id IS NULL THEN
      RAISE EXCEPTION 'Settlement idempotency conflict';
    END IF;
  END IF;

  UPDATE public.real_funds_wallets
  SET
    available_balance = available_balance + v_payout,
    reserved_balance = reserved_balance - v_trade.amount,
    updated_at = now()
  WHERE id = v_trade.wallet_id
    AND user_id = v_trade.user_id;

  UPDATE public.real_trades
  SET
    status = v_status,
    payout = v_payout,
    profit = v_profit,
    exit_round_id = p_exit_round_id,
    exit_movement_index = p_exit_movement_index,
    expiry_digit = v_digit,
    close_reason = p_close_reason,
    settlement_reference = v_reference,
    settled_at = now(),
    updated_at = now()
  WHERE id = v_trade.id
    AND status = 'OPEN';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Trade could not be closed';
  END IF;

  RETURN QUERY
  SELECT v_trade.id, v_status, v_payout, v_profit;
END;
$function$;


-- Process new recorded movements and apply configured Stop Loss
-- and Target Profit rules. This does not expire trades.
CREATE OR REPLACE FUNCTION public.aurevex_settle_due_real_trades(
  p_round_id UUID
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_round public.market_rounds%ROWTYPE;
  v_trade public.real_trades%ROWTYPE;
  v_move RECORD;
  v_last_round_started TIMESTAMPTZ;
  v_start_index INTEGER;
  v_is_win BOOLEAN;
  v_payout NUMERIC(18,2);
  v_net_usd NUMERIC(18,6);
  v_reason TEXT;
  v_closed INTEGER := 0;
BEGIN
  SELECT *
  INTO v_round
  FROM public.market_rounds
  WHERE id = p_round_id
    AND status = 'ACTIVE'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Active market round not found';
  END IF;

  FOR v_trade IN
    SELECT *
    FROM public.real_trades
    WHERE status = 'OPEN'
      AND asset = v_round.asset
    ORDER BY created_at, id
    FOR UPDATE
  LOOP

    IF COALESCE(v_trade.last_checked_round_id, v_trade.round_id)
       = p_round_id THEN

      v_start_index :=
        COALESCE(
          v_trade.last_checked_movement_index,
          v_trade.entry_movement_index
        ) + 1;

    ELSE
      SELECT starts_at
      INTO v_last_round_started
      FROM public.market_rounds
      WHERE id = COALESCE(
        v_trade.last_checked_round_id,
        v_trade.round_id
      );

      IF v_last_round_started IS NULL
         OR v_round.starts_at <= v_last_round_started THEN
        CONTINUE;
      END IF;

      v_start_index := 1;
    END IF;

    FOR v_move IN
      SELECT movement_index, digit
      FROM public.market_round_movements
      WHERE round_id = p_round_id
        AND movement_index >= v_start_index
        AND movement_index <= v_round.movement_count
      ORDER BY movement_index
    LOOP

      IF v_trade.contract_type = 'OVER_UNDER' THEN
        v_is_win := CASE
          WHEN v_trade.direction = 'OVER'
            THEN v_move.digit > v_trade.selected_digit
          WHEN v_trade.direction = 'UNDER'
            THEN v_move.digit < v_trade.selected_digit
          ELSE FALSE
        END;

      ELSIF v_trade.contract_type = 'EVEN_ODD' THEN
        v_is_win := CASE
          WHEN v_trade.direction = 'EVEN'
            THEN mod(v_move.digit, 2) = 0
          WHEN v_trade.direction = 'ODD'
            THEN mod(v_move.digit, 2) = 1
          ELSE FALSE
        END;

      ELSE
        RAISE EXCEPTION
          'Unsupported genuine contract type on trade %',
          v_trade.id;
      END IF;

      v_payout := CASE
        WHEN v_is_win THEN round(v_trade.amount * 1.95, 2)
        ELSE 0
      END;

      v_net_usd :=
        (v_payout - v_trade.amount)
        * COALESCE(v_trade.usd_per_kes, 0);

      v_reason := NULL;

      IF NOT v_is_win
         AND v_trade.stop_loss_usd IS NOT NULL
         AND v_trade.stop_loss_usd > 0
         AND v_net_usd <= -v_trade.stop_loss_usd THEN

        v_reason := 'STOP_LOSS';

      ELSIF v_is_win
         AND v_trade.profit_target_usd IS NOT NULL
         AND v_trade.profit_target_usd > 0
         AND v_net_usd >= v_trade.profit_target_usd THEN

        v_reason := 'PROFIT_TARGET';
      END IF;

      IF v_reason IS NOT NULL THEN
        PERFORM public.aurevex_close_real_trade(
          v_trade.id,
          p_round_id,
          v_move.movement_index,
          v_reason
        );

        v_closed := v_closed + 1;
        EXIT;

      ELSE
        UPDATE public.real_trades
        SET
          last_checked_round_id = p_round_id,
          last_checked_movement_index = v_move.movement_index,
          updated_at = now()
        WHERE id = v_trade.id
          AND status = 'OPEN';
      END IF;

    END LOOP;
  END LOOP;

  RETURN v_closed;
END;
$function$;

COMMIT;

-- Stop Loss and Target Profit are session controls for AUTO mode only.
-- MANUAL sessions remain open until CASH OUT or ZERO_BALANCE.
CREATE OR REPLACE FUNCTION public.aurevex_settle_due_real_trades(p_round_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_round public.market_rounds%ROWTYPE;
  v_trade public.real_trades%ROWTYPE;
  v_wallet public.real_funds_wallets%ROWTYPE;
  v_move RECORD;
  v_last_round_started TIMESTAMPTZ;
  v_start_index INTEGER;
  v_win BOOLEAN;
  v_payout NUMERIC(18,2);
  v_net_kes NUMERIC(18,2);
  v_net_usd NUMERIC(18,2);
  v_loss_counter NUMERIC(18,2);
  v_session_net NUMERIC(18,2);
  v_reason TEXT;
  v_reference TEXT;
  v_inserted UUID;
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

      IF v_trade.contract_type = 'EVEN_ODD' THEN
        v_win := CASE
          WHEN v_trade.direction = 'EVEN'
            THEN mod(v_move.digit, 2) = 0
          WHEN v_trade.direction = 'ODD'
            THEN mod(v_move.digit, 2) = 1
          ELSE FALSE
        END;
      ELSE
        v_win := CASE
          WHEN v_trade.direction = 'OVER'
            THEN v_move.digit > v_trade.selected_digit
          WHEN v_trade.direction = 'UNDER'
            THEN v_move.digit < v_trade.selected_digit
          ELSE FALSE
        END;
      END IF;

      v_payout := CASE
        WHEN v_win THEN round(v_trade.amount * 1.95, 2)
        ELSE 0
      END;

      v_net_kes := round(v_payout - v_trade.amount, 2);
      v_net_usd := round(
        v_net_kes * COALESCE(v_trade.usd_per_kes, 0),
        2
      );

      SELECT *
      INTO v_wallet
      FROM public.real_funds_wallets
      WHERE id = v_trade.wallet_id
        AND user_id = v_trade.user_id
      FOR UPDATE;

      IF NOT FOUND
         OR v_wallet.reserved_balance < v_trade.amount THEN
        RAISE EXCEPTION 'Session stake reservation is invalid';
      END IF;

      v_reference :=
        'aurevex-session-movement:'
        || v_trade.id::text || ':'
        || p_round_id::text || ':'
        || v_move.movement_index::text;

      INSERT INTO public.real_trade_movements (
        trade_id,
        round_id,
        movement_index,
        market_digit,
        stake_amount,
        payout_amount,
        net_result_kes,
        net_result_usd,
        outcome
      )
      VALUES (
        v_trade.id,
        p_round_id,
        v_move.movement_index,
        v_move.digit,
        v_trade.amount,
        v_payout,
        v_net_kes,
        v_net_usd,
        CASE WHEN v_win THEN 'WIN' ELSE 'LOSS' END
      )
      ON CONFLICT (trade_id, round_id, movement_index)
      DO NOTHING
      RETURNING id INTO v_inserted;

      IF v_inserted IS NULL THEN
        CONTINUE;
      END IF;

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
        'TRADE_STAKE',
        'SUCCEEDED',
        v_trade.amount,
        'KES',
        v_reference || ':stake',
        v_reference || ':stake',
        jsonb_build_object(
          'tradeId', v_trade.id,
          'roundId', p_round_id,
          'movementIndex', v_move.movement_index
        )
      );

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
          'KES',
          v_reference || ':payout',
          v_reference || ':payout',
          jsonb_build_object(
            'tradeId', v_trade.id,
            'roundId', p_round_id,
            'movementIndex', v_move.movement_index,
            'multiplier', 1.95
          )
        );
      END IF;

      UPDATE public.real_funds_wallets
      SET
        reserved_balance = reserved_balance - v_trade.amount,
        available_balance = available_balance + v_payout,
        updated_at = NOW()
      WHERE id = v_trade.wallet_id;

      v_loss_counter := CASE
        WHEN v_win THEN 0
        ELSE COALESCE(v_trade.consecutive_loss_usd, 0)
             + round(v_trade.amount * COALESCE(v_trade.usd_per_kes, 0), 2)
      END;

      v_session_net :=
        COALESCE(v_trade.session_net_profit_usd, 0)
        + v_net_usd;

      v_reason := NULL;

      -- Stop Loss and Target Profit apply only to AUTO sessions.
      IF COALESCE((v_trade.metadata->>'autoMode')::boolean, FALSE) THEN
        IF v_trade.stop_loss_usd IS NOT NULL
           AND v_session_net <= -v_trade.stop_loss_usd THEN
          v_reason := 'STOP_LOSS';

        ELSIF v_trade.profit_target_usd IS NOT NULL
           AND v_session_net >= v_trade.profit_target_usd THEN
          v_reason := 'PROFIT_TARGET';
        END IF;
      END IF;

      UPDATE public.real_trades
      SET
        consecutive_loss_usd = v_loss_counter,
        session_net_profit_usd = v_session_net,
        processed_movement_count = processed_movement_count + 1,
        last_checked_round_id = p_round_id,
        last_checked_movement_index = v_move.movement_index,
        payout = payout + v_payout,
        profit = profit + v_net_kes,
        updated_at = NOW()
      WHERE id = v_trade.id
        AND status = 'OPEN';

      IF v_reason IS NOT NULL THEN
        UPDATE public.real_trades
        SET
          status = CASE
            WHEN v_session_net >= 0 THEN 'WON'
            ELSE 'LOST'
          END,
          close_reason = v_reason,
          exit_round_id = p_round_id,
          exit_movement_index = v_move.movement_index,
          expiry_digit = v_move.digit,
          settlement_reference =
            'aurevex-session-close:' || v_trade.id::text,
          settled_at = NOW(),
          updated_at = NOW()
        WHERE id = v_trade.id
          AND status = 'OPEN';

        v_closed := v_closed + 1;
        EXIT;
      END IF;

      -- Reserve the next movement's stake.
      UPDATE public.real_funds_wallets
      SET
        available_balance = available_balance - v_trade.amount,
        reserved_balance = reserved_balance + v_trade.amount,
        updated_at = NOW()
      WHERE id = v_trade.wallet_id
        AND available_balance >= v_trade.amount
        AND is_frozen = FALSE
        AND reversal_due = 0;

      IF NOT FOUND THEN
        UPDATE public.real_trades
        SET
          status = CASE
            WHEN v_session_net >= 0 THEN 'WON'
            ELSE 'LOST'
          END,
          close_reason = 'ZERO_BALANCE',
          exit_round_id = p_round_id,
          exit_movement_index = v_move.movement_index,
          expiry_digit = v_move.digit,
          settlement_reference =
            'aurevex-session-close:' || v_trade.id::text,
          settled_at = NOW(),
          updated_at = NOW()
        WHERE id = v_trade.id
          AND status = 'OPEN';

        v_closed := v_closed + 1;
        EXIT;
      END IF;

      -- Update the local session state before processing another movement.
      v_trade.consecutive_loss_usd := v_loss_counter;
      v_trade.session_net_profit_usd := v_session_net;
      v_trade.last_checked_round_id := p_round_id;
      v_trade.last_checked_movement_index := v_move.movement_index;

    END LOOP;
  END LOOP;

  RETURN v_closed;
END;
$function$

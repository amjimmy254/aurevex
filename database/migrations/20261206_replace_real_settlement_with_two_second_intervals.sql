BEGIN;

-- Genuine-money sessions settle only at trade-relative 2-second boundaries.
-- Each interval, wallet movement, and audit row is committed atomically.
CREATE OR REPLACE FUNCTION public.aurevex_settle_due_real_trades_v2(p_round_id UUID)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_round public.market_rounds%ROWTYPE;
  v_trade public.real_trades%ROWTYPE;
  v_wallet public.real_funds_wallets%ROWTYPE;
  v_movement RECORD;
  v_due_count BIGINT;
  v_settlement_index BIGINT;
  v_boundary TIMESTAMPTZ;
  v_tick BIGINT;
  v_entry_tick BIGINT;
  v_win BOOLEAN;
  v_exposure NUMERIC(18,2);
  v_payout NUMERIC(18,2);
  v_net_kes NUMERIC(18,2);
  v_net_usd NUMERIC(18,2);
  v_session_net NUMERIC(18,2);
  v_loss_counter NUMERIC(18,2);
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
      AND settlement_interval_seconds = 2
    ORDER BY created_at, id
    FOR UPDATE
  LOOP
    -- Bound catch-up work per monitor invocation. Later invocations continue
    -- from the persisted counter without skipping any due interval.
    v_due_count := LEAST(
      floor(
        extract(epoch FROM (clock_timestamp() - v_trade.created_at)) / 2
      )::BIGINT,
      COALESCE(v_trade.processed_settlement_count, 0) + 120
    );

    IF v_due_count <= COALESCE(v_trade.processed_settlement_count, 0) THEN
      CONTINUE;
    END IF;

    SELECT animation_tick_index
    INTO v_entry_tick
    FROM public.market_round_movements
    WHERE round_id = v_trade.round_id
      AND movement_index = v_trade.entry_movement_index;

    IF v_entry_tick IS NULL THEN
      RAISE EXCEPTION 'Genuine trade entry movement is missing';
    END IF;

    v_exposure := round(
      v_trade.amount * COALESCE(v_trade.risk_multiplier, 1),
      2
    );

    FOR v_settlement_index IN
      COALESCE(v_trade.processed_settlement_count, 0) + 1..v_due_count
    LOOP
      v_boundary := v_trade.created_at
        + make_interval(secs => (v_settlement_index * 2)::DOUBLE PRECISION);
      v_tick := public.aurevex_animation_tick_at(v_boundary);

      IF v_tick <= v_entry_tick THEN
        RAISE EXCEPTION 'Settlement boundary did not advance beyond entry movement';
      END IF;

      SELECT *
      INTO v_movement
      FROM public.aurevex_market_movement_at_tick(v_trade.asset, v_tick);

      -- A late round-advance worker must not cause a premature result.
      -- The next monitor invocation will retry this exact interval.
      IF NOT FOUND THEN
        EXIT;
      END IF;

      IF v_trade.contract_type = 'EVEN_ODD' THEN
        v_win := CASE
          WHEN v_trade.direction = 'EVEN'
            THEN mod(v_movement.market_digit, 2) = 0
          WHEN v_trade.direction = 'ODD'
            THEN mod(v_movement.market_digit, 2) = 1
          ELSE FALSE
        END;
      ELSIF v_trade.contract_type = 'OVER_UNDER' THEN
        v_win := CASE
          WHEN v_trade.direction = 'OVER'
            THEN v_movement.market_digit > v_trade.selected_digit
          WHEN v_trade.direction = 'UNDER'
            THEN v_movement.market_digit < v_trade.selected_digit
          ELSE FALSE
        END;
      ELSE
        RAISE EXCEPTION 'Unsupported genuine trade contract type';
      END IF;

      v_payout := CASE
        WHEN v_win THEN round(v_exposure * 1.95, 2)
        ELSE 0
      END;
      v_net_kes := round(v_payout - v_exposure, 2);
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
         OR v_wallet.reserved_balance < v_exposure THEN
        RAISE EXCEPTION 'Genuine session stake reservation is invalid';
      END IF;

      INSERT INTO public.real_trade_settlements (
        trade_id, settlement_index, boundary_at,
        animation_tick_index, round_id, movement_index,
        market_digit, outcome, stake_amount, payout_amount,
        net_result_kes, net_result_usd
      )
      VALUES (
        v_trade.id, v_settlement_index, v_boundary,
        v_tick, v_movement.round_id, v_movement.movement_index,
        v_movement.market_digit,
        CASE WHEN v_win THEN 'WIN' ELSE 'LOSS' END,
        v_exposure, v_payout, v_net_kes, v_net_usd
      )
      ON CONFLICT DO NOTHING
      RETURNING id INTO v_inserted;

      -- A committed ledger row and its wallet/counter updates are atomic.
      -- A conflict here therefore indicates an inconsistent pre-existing
      -- ledger mapping; never silently skip the interval or loop forever.
      IF v_inserted IS NULL THEN
        RAISE EXCEPTION
          'Settlement ledger conflict for trade % interval % tick %',
          v_trade.id, v_settlement_index, v_tick;
      END IF;

      v_reference :=
        'aurevex-two-second:' || v_trade.id::TEXT
        || ':' || v_settlement_index::TEXT;

      INSERT INTO public.real_funds_transactions (
        user_id, wallet_id, transaction_type, status, amount,
        currency, source_reference, idempotency_key, metadata
      )
      VALUES (
        v_trade.user_id, v_trade.wallet_id, 'TRADE_STAKE',
        'SUCCEEDED', v_exposure, v_trade.currency,
        v_reference || ':stake', v_reference || ':stake',
        jsonb_build_object(
          'tradeId', v_trade.id,
          'settlementIndex', v_settlement_index,
          'boundaryAt', v_boundary,
          'roundId', v_movement.round_id,
          'movementIndex', v_movement.movement_index
        )
      );

      IF v_payout > 0 THEN
        INSERT INTO public.real_funds_transactions (
          user_id, wallet_id, transaction_type, status, amount,
          currency, source_reference, idempotency_key, metadata
        )
        VALUES (
          v_trade.user_id, v_trade.wallet_id, 'TRADE_PAYOUT',
          'SUCCEEDED', v_payout, v_trade.currency,
          v_reference || ':payout', v_reference || ':payout',
          jsonb_build_object(
            'tradeId', v_trade.id,
            'settlementIndex', v_settlement_index,
            'marketDigit', v_movement.market_digit,
            'multiplier', 1.95
          )
        );
      END IF;

      UPDATE public.real_funds_wallets
      SET reserved_balance = reserved_balance - v_exposure,
          available_balance = available_balance + v_payout,
          updated_at = NOW()
      WHERE id = v_trade.wallet_id;

      v_session_net := COALESCE(v_trade.session_net_profit_usd, 0)
        + v_net_usd;
      v_loss_counter := CASE
        WHEN v_win THEN 0
        ELSE COALESCE(v_trade.consecutive_loss_usd, 0)
          + round(v_exposure * COALESCE(v_trade.usd_per_kes, 0), 2)
      END;

      v_reason := NULL;
      IF COALESCE((v_trade.metadata->>'autoMode')::BOOLEAN, FALSE) THEN
        IF v_trade.stop_loss_usd IS NOT NULL
           AND v_session_net <= -v_trade.stop_loss_usd THEN
          v_reason := 'STOP_LOSS';
        ELSIF v_trade.profit_target_usd IS NOT NULL
           AND v_session_net >= v_trade.profit_target_usd THEN
          v_reason := 'PROFIT_TARGET';
        END IF;
      END IF;

      UPDATE public.real_trades
      SET consecutive_loss_usd = v_loss_counter,
          session_net_profit_usd = v_session_net,
          processed_settlement_count = v_settlement_index,
          processed_movement_count = v_settlement_index,
          last_checked_round_id = v_movement.round_id,
          last_checked_movement_index = v_movement.movement_index,
          payout = COALESCE(payout, 0) + v_payout,
          profit = COALESCE(profit, 0) + v_net_kes,
          updated_at = NOW()
      WHERE id = v_trade.id
        AND status = 'OPEN';

      IF v_reason IS NOT NULL THEN
        UPDATE public.real_trades
        SET status = CASE WHEN v_session_net >= 0 THEN 'WON' ELSE 'LOST' END,
            close_reason = v_reason,
            exit_round_id = v_movement.round_id,
            exit_movement_index = v_movement.movement_index,
            expiry_digit = v_movement.market_digit,
            settlement_reference = 'aurevex-two-second-close:' || v_trade.id::TEXT,
            settled_at = NOW(),
            updated_at = NOW()
        WHERE id = v_trade.id AND status = 'OPEN';
        v_closed := v_closed + 1;
        EXIT;
      END IF;

      -- Reserve the next interval's exposure. If it cannot be reserved,
      -- close cleanly with no outstanding reserved funds.
      UPDATE public.real_funds_wallets
      SET available_balance = available_balance - v_exposure,
          reserved_balance = reserved_balance + v_exposure,
          updated_at = NOW()
      WHERE id = v_trade.wallet_id
        AND available_balance >= v_exposure
        AND is_frozen = FALSE
        AND reversal_due = 0;

      IF NOT FOUND THEN
        UPDATE public.real_trades
        SET status = CASE WHEN v_session_net >= 0 THEN 'WON' ELSE 'LOST' END,
            close_reason = 'ZERO_BALANCE',
            exit_round_id = v_movement.round_id,
            exit_movement_index = v_movement.movement_index,
            expiry_digit = v_movement.market_digit,
            settlement_reference = 'aurevex-two-second-close:' || v_trade.id::TEXT,
            settled_at = NOW(),
            updated_at = NOW()
        WHERE id = v_trade.id AND status = 'OPEN';
        v_closed := v_closed + 1;
        EXIT;
      END IF;

      v_trade.processed_settlement_count := v_settlement_index;
      v_trade.processed_movement_count := v_settlement_index;
      v_trade.last_checked_round_id := v_movement.round_id;
      v_trade.last_checked_movement_index := v_movement.movement_index;
      v_trade.session_net_profit_usd := v_session_net;
      v_trade.consecutive_loss_usd := v_loss_counter;
    END LOOP;
  END LOOP;

  RETURN v_closed;
END;
$function$;

COMMIT;

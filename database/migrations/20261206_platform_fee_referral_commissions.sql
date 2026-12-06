-- AUREVEX verified platform-fee events and daily referral commission processing.
CREATE TABLE IF NOT EXISTS public.platform_fee_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.app_users(id) ON DELETE RESTRICT,
  source_reference text NOT NULL UNIQUE,
  fee_amount numeric(18,2) NOT NULL CHECK (fee_amount > 0),
  currency text NOT NULL DEFAULT 'KES' CHECK (currency = 'KES'),
  status text NOT NULL DEFAULT 'CONFIRMED'
    CHECK (status IN ('PENDING', 'CONFIRMED', 'REVERSED')),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS platform_fee_events_status_created_idx
  ON public.platform_fee_events (status, created_at);

CREATE OR REPLACE FUNCTION public.aurevex_process_referral_commissions(p_earning_date date)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_inserted integer := 0;
BEGIN
  IF p_earning_date IS NULL
     OR p_earning_date >= (now() AT TIME ZONE 'Africa/Nairobi')::date THEN
    RAISE EXCEPTION 'Only completed Nairobi calendar days can be processed';
  END IF;

  INSERT INTO public.referral_commissions (
    referrer_user_id, referred_user_id, source_reference,
    eligible_platform_revenue, commission_rate, commission_amount,
    currency, status, earning_date
  )
  SELECT
    referred_user.referred_by, fee.user_id,
    'platform-fee:' || fee.id::text, fee.fee_amount,
    0.1000, round(fee.fee_amount * 0.1000, 2),
    fee.currency, 'PENDING', p_earning_date
  FROM public.platform_fee_events fee
  JOIN public.app_users referred_user ON referred_user.id = fee.user_id
  WHERE fee.status = 'CONFIRMED'
    AND (fee.created_at AT TIME ZONE 'Africa/Nairobi')::date = p_earning_date
    AND referred_user.referred_by IS NOT NULL
  ON CONFLICT (source_reference) DO NOTHING;

  GET DIAGNOSTICS v_inserted = ROW_COUNT;

  UPDATE public.referral_commissions commission
  SET status = 'VOID'
  FROM public.platform_fee_events fee
  WHERE commission.source_reference = 'platform-fee:' || fee.id::text
    AND fee.status = 'REVERSED'
    AND commission.status = 'PENDING';

  RETURN v_inserted;
END;
$$;

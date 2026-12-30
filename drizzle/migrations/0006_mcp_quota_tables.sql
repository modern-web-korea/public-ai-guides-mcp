-- MCP access: on/off switch, limits and daily counts. No question text, no visitor data.
CREATE TABLE public.mcp_settings (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  enabled boolean NOT NULL DEFAULT false,
  hourly_limit integer NOT NULL DEFAULT 60 CHECK (hourly_limit >= 0),
  daily_limit integer NOT NULL DEFAULT 300 CHECK (daily_limit >= 0)
);
GRANT ALL ON public.mcp_settings TO service_role;
REVOKE ALL ON public.mcp_settings FROM anon, authenticated;
ALTER TABLE public.mcp_settings ENABLE ROW LEVEL SECURITY;
INSERT INTO public.mcp_settings (id) VALUES (1);

CREATE TABLE public.mcp_search_counts (
  day date NOT NULL,
  hour smallint NOT NULL CHECK (hour BETWEEN 0 AND 23),
  searches integer NOT NULL DEFAULT 0,
  refused integer NOT NULL DEFAULT 0,
  PRIMARY KEY (day, hour)
);
GRANT ALL ON public.mcp_search_counts TO service_role;
REVOKE ALL ON public.mcp_search_counts FROM anon, authenticated;
ALTER TABLE public.mcp_search_counts ENABLE ROW LEVEL SECURITY;

-- Counts one MCP search. Returns 'ok', 'off', 'hour' or 'day'. The settings row lock makes
-- check and count one step, so parallel requests cannot pass the limit. Korean time.
CREATE FUNCTION public.consume_mcp_quota()
RETURNS text LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_settings public.mcp_settings%ROWTYPE;
  v_now timestamp;
  v_day_hits integer;
  v_hour_hits integer;
  v_result text := 'ok';
BEGIN
  SELECT * INTO v_settings FROM public.mcp_settings WHERE id = 1 FOR UPDATE;
  IF NOT FOUND OR NOT v_settings.enabled THEN RETURN 'off'; END IF;
  -- Read the clock after the lock: a request that waited must count in the hour it runs.
  v_now := clock_timestamp() AT TIME ZONE 'Asia/Seoul';

  SELECT coalesce(sum(searches), 0),
         coalesce(sum(searches) FILTER (WHERE hour = extract(hour FROM v_now)), 0)
    INTO v_day_hits, v_hour_hits
    FROM public.mcp_search_counts WHERE day = v_now::date;
  IF v_day_hits >= v_settings.daily_limit THEN v_result := 'day';
  ELSIF v_hour_hits >= v_settings.hourly_limit THEN v_result := 'hour';
  END IF;

  INSERT INTO public.mcp_search_counts AS c (day, hour, searches, refused)
  VALUES (v_now::date, extract(hour FROM v_now)::smallint,
          CASE WHEN v_result = 'ok' THEN 1 ELSE 0 END, CASE WHEN v_result = 'ok' THEN 0 ELSE 1 END)
  ON CONFLICT (day, hour) DO UPDATE
    SET searches = c.searches + EXCLUDED.searches, refused = c.refused + EXCLUDED.refused;
  RETURN v_result;
END;
$$;
REVOKE ALL ON FUNCTION public.consume_mcp_quota() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_mcp_quota() TO service_role;
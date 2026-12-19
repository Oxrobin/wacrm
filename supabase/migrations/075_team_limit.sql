-- ============================================================
-- 075_team_limit.sql — enforce the plan's team limit in the database
--
--   1. plan_limits: one row holding this installation's member limit.
--        The plan itself comes from NEXT_PUBLIC_PLAN, so the app writes
--        the row each time the production server starts
--        (src/instrumentation.ts). No row, or NULL = no limit.
--   2. profiles trigger: nobody can join a full account, whichever way
--        they get there. Existing members above the limit stay.
--   3. account_invitations trigger: pending invitations hold a seat, as
--        in the app.
--
-- Both refuse with SQLSTATE PLN01.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

CREATE TABLE IF NOT EXISTS plan_limits (
  id         boolean PRIMARY KEY DEFAULT true CHECK (id),
  -- Members per account, owner included.
  team_limit integer CHECK (team_limit > 0)
);

-- No policies: only the server may read or change it.
ALTER TABLE plan_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON plan_limits FROM anon, authenticated;
GRANT ALL ON plan_limits TO service_role;

CREATE OR REPLACE FUNCTION public.enforce_team_limit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_limit integer;
  v_used integer;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.account_id IS NOT DISTINCT FROM OLD.account_id THEN
    RETURN NEW;
  END IF;

  SELECT team_limit INTO v_limit FROM plan_limits;
  IF v_limit IS NULL THEN
    RETURN NEW;
  END IF;

  -- Two people taking the last seat at once must take turns.
  PERFORM 1 FROM accounts WHERE id = NEW.account_id FOR NO KEY UPDATE;

  SELECT count(*) INTO v_used FROM profiles WHERE account_id = NEW.account_id;
  IF TG_TABLE_NAME = 'account_invitations' THEN
    v_used := v_used + (
      SELECT count(*) FROM account_invitations
      WHERE account_id = NEW.account_id
        AND accepted_at IS NULL
        AND expires_at > now()
    );
  END IF;

  IF v_used >= v_limit THEN
    RAISE EXCEPTION 'This team has reached the member limit of its plan'
      USING ERRCODE = 'PLN01';
  END IF;
  RETURN NEW;
END;
$$;

ALTER FUNCTION public.enforce_team_limit() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.enforce_team_limit() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS enforce_team_limit ON profiles;
CREATE TRIGGER enforce_team_limit
  BEFORE INSERT OR UPDATE OF account_id ON profiles
  FOR EACH ROW EXECUTE FUNCTION public.enforce_team_limit();

DROP TRIGGER IF EXISTS enforce_team_limit ON account_invitations;
CREATE TRIGGER enforce_team_limit
  BEFORE INSERT ON account_invitations
  FOR EACH ROW EXECUTE FUNCTION public.enforce_team_limit();

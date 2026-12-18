-- ============================================================
-- 073_office_hours.sql — office hours for the auto-reply bot
--
--   1. ai_configs: when the bot may reply, and the office hours
--        auto_reply_mode   'always' | 'outside_hours' |
--                          'outside_hours_or_offline'
--        office_time_zone  IANA name
--        office_hours      7 entries, Sunday first:
--                          {"open": bool, "start": "HH:MM", "end": "HH:MM"}
--                          ("00:00" as an end means midnight)
--      Existing accounts move to 'outside_hours', the product default.
--   2. conversations.ai_handed_off_at + resume_ai_after_handoff()
--        Lets the bot pick a handed-off chat up again in a later
--        out-of-office period when no human has replied. It leaves
--        ai_handoff_message_at alone, so claim_ai_handoff() still refuses
--        a second handoff message.
--   3. count_ai_chats_outside_office_hours() for the dashboard hint.
--
-- RLS: ai_configs and conversations keep their account-membership
-- policies, which cover the new columns.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

ALTER TABLE ai_configs
  ADD COLUMN IF NOT EXISTS auto_reply_mode text NOT NULL DEFAULT 'outside_hours',
  ADD COLUMN IF NOT EXISTS office_time_zone text NOT NULL DEFAULT 'Asia/Shanghai',
  ADD COLUMN IF NOT EXISTS office_hours jsonb NOT NULL DEFAULT '[
    {"open": false, "start": "09:00", "end": "18:00"},
    {"open": true,  "start": "09:00", "end": "18:00"},
    {"open": true,  "start": "09:00", "end": "18:00"},
    {"open": true,  "start": "09:00", "end": "18:00"},
    {"open": true,  "start": "09:00", "end": "18:00"},
    {"open": true,  "start": "09:00", "end": "18:00"},
    {"open": true,  "start": "09:00", "end": "18:00"}
  ]'::jsonb;

ALTER TABLE ai_configs
  DROP CONSTRAINT IF EXISTS ai_configs_auto_reply_mode_check;
ALTER TABLE ai_configs
  ADD CONSTRAINT ai_configs_auto_reply_mode_check
  CHECK (auto_reply_mode IN ('always', 'outside_hours', 'outside_hours_or_offline'));

ALTER TABLE ai_configs
  DROP CONSTRAINT IF EXISTS ai_configs_office_hours_check;
ALTER TABLE ai_configs
  ADD CONSTRAINT ai_configs_office_hours_check
  CHECK (CASE WHEN jsonb_typeof(office_hours) = 'array'
              THEN jsonb_array_length(office_hours) = 7
              ELSE false END);

-- Set only while the bot itself handed the chat off. A person pausing or
-- resuming the bot clears it, so a manual pause is never undone.
ALTER TABLE conversations
  ADD COLUMN IF NOT EXISTS ai_handed_off_at timestamptz;

-- Same as 072, plus ai_handed_off_at.
CREATE OR REPLACE FUNCTION public.claim_ai_handoff(
  p_conversation_id uuid,
  p_summary text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_told_at timestamptz;
  v_send boolean;
BEGIN
  SELECT c.ai_handoff_message_at INTO v_told_at
  FROM conversations c
  WHERE c.id = p_conversation_id
    AND NOT c.ai_autoreply_disabled
    AND c.assigned_agent_id IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  v_send := v_told_at IS NULL OR EXISTS (
    SELECT 1 FROM messages m
    WHERE m.conversation_id = p_conversation_id
      AND m.sender_type = 'agent'
      AND m.status <> 'failed'
      AND m.created_at > v_told_at
  );

  UPDATE conversations
  SET ai_autoreply_disabled = true,
      ai_handoff_summary = p_summary,
      ai_handed_off_at = now(),
      ai_handoff_message_at = CASE WHEN v_send THEN now() ELSE v_told_at END
  WHERE id = p_conversation_id;

  RETURN v_send;
END;
$$;

ALTER FUNCTION public.claim_ai_handoff(uuid, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.claim_ai_handoff(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_ai_handoff(uuid, text) TO service_role;

-- Switch the bot back on for a chat it handed off before p_period_start
-- (the start of the current out-of-office period), with a fresh reply
-- budget. Refuses when a human has replied since, or when the chat belongs
-- to anyone but the agent the handoff routes to.
-- Returns whether the bot may reply now, which is also true when a
-- concurrent message has just switched it back on.
CREATE OR REPLACE FUNCTION public.resume_ai_after_handoff(
  p_conversation_id uuid,
  p_period_start timestamptz,
  p_handoff_agent_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE conversations c
  SET ai_autoreply_disabled = false,
      ai_reply_count = 0,
      ai_handoff_summary = NULL,
      ai_handed_off_at = NULL,
      assigned_agent_id = NULL
  WHERE c.id = p_conversation_id
    AND c.ai_autoreply_disabled
    AND c.ai_handed_off_at < p_period_start
    AND (c.assigned_agent_id IS NULL OR c.assigned_agent_id = p_handoff_agent_id)
    AND NOT EXISTS (
      SELECT 1 FROM messages m
      WHERE m.conversation_id = c.id
        AND m.sender_type = 'agent'
        AND m.status <> 'failed'
        AND m.created_at > c.ai_handed_off_at
    );

  RETURN EXISTS (
    SELECT 1 FROM conversations c
    WHERE c.id = p_conversation_id
      AND NOT c.ai_autoreply_disabled
      AND c.assigned_agent_id IS NULL
  );
END;
$$;

ALTER FUNCTION public.resume_ai_after_handoff(uuid, timestamptz, uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.resume_ai_after_handoff(uuid, timestamptz, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.resume_ai_after_handoff(uuid, timestamptz, uuid) TO service_role;

-- Chats the bot answered outside office hours since p_since. Runs as the
-- caller, so RLS limits it to their own account.
CREATE OR REPLACE FUNCTION public.count_ai_chats_outside_office_hours(
  p_since timestamptz
)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT count(DISTINCT m.conversation_id)::integer
  FROM ai_configs a
  JOIN conversations c ON c.account_id = a.account_id
  JOIN messages m ON m.conversation_id = c.id
  CROSS JOIN LATERAL (
    SELECT m.created_at AT TIME ZONE a.office_time_zone AS at
  ) l
  CROSS JOIN LATERAL (
    SELECT a.office_hours -> extract(dow FROM l.at)::integer AS d
  ) h
  WHERE m.ai_generated
    AND m.status <> 'failed'
    AND m.created_at >= p_since
    AND NOT COALESCE(
      (h.d ->> 'open')::boolean
      AND l.at::time >= (h.d ->> 'start')::time
      AND (h.d ->> 'end' = '00:00' OR l.at::time < (h.d ->> 'end')::time),
      false
    );
$$;

REVOKE ALL ON FUNCTION public.count_ai_chats_outside_office_hours(timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.count_ai_chats_outside_office_hours(timestamptz) TO authenticated, service_role;

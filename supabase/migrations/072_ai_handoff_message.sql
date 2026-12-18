-- ============================================================
-- 072_ai_handoff_message.sql — polite handoff for the auto-reply bot
--
--   1. ai_configs.handoff_message
--        What the customer is told when the bot hands over to a human.
--        NULL = the app's default text.
--   2. ai_configs.auto_reply_max_per_conversation now defaults to 2.
--        Existing accounts keep the number they have.
--   3. conversations.ai_handoff_message_at + claim_ai_handoff()
--        Guarantees one handoff message per conversation until a human
--        has replied, even when several inbound messages race.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

ALTER TABLE ai_configs
  ADD COLUMN IF NOT EXISTS handoff_message text;
ALTER TABLE ai_configs
  DROP CONSTRAINT IF EXISTS ai_configs_handoff_message_length;
ALTER TABLE ai_configs
  ADD CONSTRAINT ai_configs_handoff_message_length
  CHECK (char_length(handoff_message) <= 500);

ALTER TABLE ai_configs
  ALTER COLUMN auto_reply_max_per_conversation SET DEFAULT 2;

ALTER TABLE conversations
  ADD COLUMN IF NOT EXISTS ai_handoff_message_at timestamptz;

-- Pause the bot on a conversation and leave the internal note. Returns:
--   true  → handed off; the caller must send the handoff message
--   false → handed off, but the customer was already told and no human
--           has replied since, so send nothing
--   NULL  → not handed off: the bot is already paused here or a human
--           owns the conversation
-- The row lock makes concurrent callers take turns, so only one of them
-- can ever be told to send.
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
      ai_handoff_message_at = CASE WHEN v_send THEN now() ELSE v_told_at END
  WHERE id = p_conversation_id;

  RETURN v_send;
END;
$$;

ALTER FUNCTION public.claim_ai_handoff(uuid, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.claim_ai_handoff(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_ai_handoff(uuid, text) TO service_role;

-- ============================================================
-- 074_resume_ai_after_human_reply.sql
--
-- resume_ai_after_handoff() (073) refused once a human had replied, so
-- those chats lost their out-of-office cover until someone clicked
-- "Resume AI". A human reply no longer blocks it.
--
-- Still left alone:
--   - chats someone took over or paused by hand (ai_handed_off_at is NULL)
--   - chats assigned to a person. The one exception is the agent the bot
--     itself routed the handoff to, until a human replies; from then on
--     the chat counts as theirs.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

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
    AND (
      c.assigned_agent_id IS NULL
      OR (
        c.assigned_agent_id = p_handoff_agent_id
        AND NOT EXISTS (
          SELECT 1 FROM messages m
          WHERE m.conversation_id = c.id
            AND m.sender_type = 'agent'
            AND m.status <> 'failed'
            AND m.created_at > c.ai_handed_off_at
        )
      )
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

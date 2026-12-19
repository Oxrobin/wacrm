-- ============================================================
-- 076_ai_reply_count_since_human.sql
--
-- conversations.ai_reply_count counted every AI reply a chat ever had, so
-- long-running chats reached "Max AI replies before handoff" for good.
-- It now counts the AI replies since the last human reply: a human
-- message sets it back to 0. "Resume AI" already does.
--
-- Whether the bot is paused in a chat is not changed here.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

CREATE OR REPLACE FUNCTION public.reset_ai_reply_count()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE conversations
  SET ai_reply_count = 0
  WHERE id = NEW.conversation_id
    AND ai_reply_count <> 0;
  RETURN NULL;
END;
$$;

ALTER FUNCTION public.reset_ai_reply_count() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.reset_ai_reply_count() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS reset_ai_reply_count ON messages;
CREATE TRIGGER reset_ai_reply_count
  AFTER INSERT ON messages
  FOR EACH ROW
  WHEN (NEW.sender_type = 'agent' AND NEW.status <> 'failed')
  EXECUTE FUNCTION public.reset_ai_reply_count();

-- Bring existing chats in line. Never raises a count, so a "Resume AI"
-- since the last human reply keeps its fresh budget.
WITH since_human AS (
  SELECT c.id, (
    SELECT count(*)
    FROM messages m
    WHERE m.conversation_id = c.id
      AND m.sender_type = 'bot'
      AND m.ai_generated
      AND m.created_at > COALESCE((
        SELECT max(h.created_at)
        FROM messages h
        WHERE h.conversation_id = c.id
          AND h.sender_type = 'agent'
          AND h.status <> 'failed'
      ), '-infinity')
  ) AS replies
  FROM conversations c
  WHERE c.ai_reply_count > 0
)
UPDATE conversations c
SET ai_reply_count = s.replies
FROM since_human s
WHERE c.id = s.id
  AND c.ai_reply_count > s.replies;

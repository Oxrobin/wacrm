-- ============================================================
-- 071_message_translations.sql — chat translation in the inbox
--
--   1. profiles.auto_translate / preferred_language
--        Per-user settings ("Auto-translate messages", "My language").
--        Covered by the existing profiles_update policy: each user can
--        only change their own row.
--   2. message_translations
--        One stored translation per message + target language, so a
--        message is only ever paid for once per language.
--   3. ai_usage_log.mode accepts 'translate'
--        Translation tokens show up in AI usage next to drafts and
--        auto-replies.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

-- ---- 1. Per-user settings ------------------------------------
ALTER TABLE profiles
  ADD COLUMN IF NOT EXISTS auto_translate boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS preferred_language text NOT NULL DEFAULT 'zh';

ALTER TABLE profiles
  DROP CONSTRAINT IF EXISTS profiles_preferred_language_check;
ALTER TABLE profiles
  ADD CONSTRAINT profiles_preferred_language_check
  CHECK (preferred_language ~ '^[a-z]{2,3}$');

-- ---- 2. Stored translations ----------------------------------
CREATE TABLE IF NOT EXISTS message_translations (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id           uuid NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  -- Denormalized so the inbox can load a thread's translations in one
  -- query, the same way message_reactions does.
  conversation_id      uuid NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  target_lang          text NOT NULL CHECK (target_lang ~ '^[a-z]{2,3}$'),
  -- NULL = checked, and no translation is needed (the message is already
  -- in the target language). Stored so it isn't sent to the AI again.
  translated_text      text,
  detected_source_lang text,
  created_at           timestamptz NOT NULL DEFAULT now(),
  UNIQUE (message_id, target_lang)
);

CREATE INDEX IF NOT EXISTS idx_message_translations_conversation
  ON message_translations(conversation_id, target_lang, created_at DESC);

ALTER TABLE message_translations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS message_translations_select ON message_translations;
CREATE POLICY message_translations_select ON message_translations
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM conversations c
      WHERE c.id = message_translations.conversation_id
        AND is_account_member(c.account_id)
    )
  );

-- Written only by the server (service role) after it has checked access
-- to the message, so a browser client can't plant a fake translation
-- that a teammate would then read as the customer's words.
REVOKE ALL ON message_translations FROM anon;
REVOKE INSERT, UPDATE, DELETE ON message_translations FROM authenticated;
GRANT SELECT ON message_translations TO authenticated;
GRANT ALL ON message_translations TO service_role;

-- ---- 3. Usage log --------------------------------------------
ALTER TABLE ai_usage_log
  DROP CONSTRAINT IF EXISTS ai_usage_log_mode_check;
ALTER TABLE ai_usage_log
  ADD CONSTRAINT ai_usage_log_mode_check
  CHECK (mode IN ('auto_reply', 'draft', 'translate'));

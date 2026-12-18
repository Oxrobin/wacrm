# Sunvolt Sales Hub: new features to build

This repo is a fork of the open-source wacrm (Next.js 16 + Supabase), rebranded as
"Sunvolt Sales Hub" with a Chinese interface (`NEXT_PUBLIC_APP_LOCALE=zh`,
translations in `messages/zh.json`, built by `rebrand/add-chinese.mjs`).
The AI assistant already works (bring-your-own-key, OpenAI-compatible provider,
currently Groq). Build the three features below. Work on one feature at a time.

## General rules
- Read the existing code first and reuse what's there: the AI provider client used
  for drafts / auto-reply / Playground, the auto-reply bot and its handoff logic,
  the settings pages, and the i18n setup.
- Every new UI text goes into `messages/en.json` AND `messages/zh.json` (Simplified
  Chinese), and also into `rebrand/zh-translations.json` so `add-chinese.mjs`
  keeps it. Other language files can fall back to English.
- Database changes: a new numbered SQL migration in `supabase/migrations/`
  (next free number), idempotent like the existing ones, with RLS that follows
  the existing account-membership pattern. Tell the user to apply it with
  `npx supabase db push --remote`.
- All AI calls go through the account's configured provider and key. Never
  hard-code keys. Handle "AI not configured" and provider errors gracefully.
- After each feature: `npm run build` must pass with no errors.
- Don't change the WhatsApp sending logic beyond what is needed.

## Feature 1: Chat translation in the inbox
Goal: a Chinese-speaking salesperson can read and answer customers who write in
Spanish, Arabic, Portuguese, English, etc.

Incoming:
- Each customer message whose language differs from the user's preferred language
  shows a translation under the original text (small, muted, with a "translated"
  label and a way to collapse it).
- Default ON. A per-user setting "Auto-translate messages" (on/off) plus
  "My language" (default Chinese `zh`). Put it on the user's settings/profile page.
- When auto-translate is off, show a small "翻译 / Translate" action on each
  customer message to translate just that one.
- Store translations so each message is translated once (e.g. a
  `message_translations` table: message_id, target_lang, translated_text,
  detected_source_lang, created_at; unique on message_id + target_lang).
  Translate lazily when a conversation is opened, a few messages at a time,
  never blocking the thread from loading.
- Also translate the conversation-list preview line if cheap; optional.

Outgoing:
- In the composer, a "Translate before sending" toggle (on by default when the
  customer's language differs from the user's language). The salesperson types in
  Chinese; before sending, show a preview of the text in the customer's language
  (language detected from the customer's recent messages) with buttons
  "Send translation" / "Edit" / "Send original".
- The AI "Draft with AI" (✨) result should also show a Chinese translation next
  to it, so the salesperson understands what will be sent.

Prompt for the model: translate faithfully, keep numbers, prices, product codes,
units, emoji and line breaks; no explanations; return only the translation.

## Feature 2: AI auto-reply with a polite handoff
Goal: outside office hours (Feature 3) the AI answers like the company's
salesperson, at most N times, then tells the customer a human will follow up.

- Setting "Max AI replies before handoff" (existing setting: make default 2).
- When the bot would send reply number N+1, or decides it can't help (discounts,
  prices to confirm, complaints, anything not in the knowledge base), it sends ONE
  final handoff message to the customer instead, in the customer's language,
  then hands off as today (internal note, chat routed to the configured queue).
- New setting "Handoff message" with default:
  "Thank you for your message! A colleague will reply to you personally as soon as
  they are available." The AI translates it into the customer's language when
  sending. Keep it short.
- The bot must never send more than one handoff message per conversation until a
  human has replied.
- Playground should show the handoff message the customer would receive.

## Feature 3: Office hours
Goal: during working hours humans answer; the AI only covers the gaps.

- Account setting "Office hours": time zone (default Asia/Shanghai) and, per
  weekday, open/closed + start/end time (default Mon–Sat 09:00–18:00, Sun closed).
- Auto-reply mode: "Always" (current behaviour) / "Only outside office hours" /
  "Outside office hours or when no teammate is online" (uses the existing
  presence data). Default: "Only outside office hours".
- Show the current status on the AI Assistant setup page, e.g.
  "Now: outside office hours, so the AI will reply".
- Optional: a dashboard hint "AI replied to N chats outside office hours".

## Done means
- All three features work in `npm run dev` with the demo data, including the
  Chinese interface, and `npm run build` passes.
- New migration(s) listed, with the command to apply them.
- A short summary for the user of what changed and how to test it.

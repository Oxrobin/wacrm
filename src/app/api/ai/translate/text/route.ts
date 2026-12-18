import { NextResponse, after } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import {
  detectLanguage,
  logTranslateUsage,
  requireAiConfig,
  translateTexts,
} from '@/lib/ai/translate'
import { AiError } from '@/lib/ai/types'
import { getT } from '@/lib/i18n/translate'
import {
  MAX_TRANSLATE_CHARS,
  TRANSLATABLE_CONTENT_TYPES,
  hasTranslatableText,
  normalizeLang,
} from '@/lib/translation/languages'
import { planLock } from '@/lib/plan-guard'

const t = getT('Api')

/** Recent customer messages used to work out their language. */
const DETECT_SAMPLE = 5

/**
 * POST /api/ai/translate/text  (agent+)
 *
 * Body: { conversation_id, text, target_lang? }
 * Returns: { translated_text, source_lang, target_lang }
 *
 * Translates composer text. Without `target_lang` the language is detected
 * from the customer's recent messages. `translated_text` is null when the
 * text is already in the target language. Nothing is sent or stored.
 */
export async function POST(request: Request) {
  const locked = planLock('translation')
  if (locked) return locked

  try {
    const { supabase, accountId, userId } = await requireRole('agent')

    const body = await request.json().catch(() => null)
    const conversationId =
      typeof body?.conversation_id === 'string' ? body.conversation_id : ''
    const text = typeof body?.text === 'string' ? body.text.trim() : ''
    if (!conversationId) {
      return NextResponse.json({ error: t('ai.conversationIdRequired') }, { status: 400 })
    }
    if (!text) {
      return NextResponse.json({ error: t('common.invalidRequestBody') }, { status: 400 })
    }
    if (text.length > MAX_TRANSLATE_CHARS) {
      return NextResponse.json(
        { error: t('ai.translateTooLong', { max: MAX_TRANSLATE_CHARS }) },
        { status: 400 },
      )
    }

    const userLimit = checkRateLimit(`ai-translate:${userId}`, RATE_LIMITS.aiTranslate)
    if (!userLimit.success) return rateLimitResponse(userLimit)
    const accountLimit = checkRateLimit(
      `ai-translate-acct:${accountId}`,
      RATE_LIMITS.aiTranslateAccount,
    )
    if (!accountLimit.success) return rateLimitResponse(accountLimit)

    // RLS: a missing row means "not yours / not found" either way.
    const { data: conversation, error: convErr } = await supabase
      .from('conversations')
      .select('id')
      .eq('id', conversationId)
      .maybeSingle()
    if (convErr) {
      console.error('[ai/translate] conversation lookup error:', convErr)
      return NextResponse.json({ error: t('common.failedToLoadConversation') }, { status: 500 })
    }
    if (!conversation) {
      return NextResponse.json({ error: t('common.conversationNotFound') }, { status: 404 })
    }

    const config = await requireAiConfig(supabase, accountId)

    let targetLang = normalizeLang(body?.target_lang)
    if (!targetLang) {
      const { data, error } = await supabase
        .from('messages')
        .select('content_text')
        .eq('conversation_id', conversationId)
        .eq('sender_type', 'customer')
        .in('content_type', [...TRANSLATABLE_CONTENT_TYPES])
        .not('content_text', 'is', null)
        .order('created_at', { ascending: false })
        .limit(DETECT_SAMPLE)
      if (error) {
        console.error('[ai/translate] recent messages error:', error)
        return NextResponse.json({ error: t('ai.translateFailed') }, { status: 500 })
      }
      const samples = ((data ?? []) as { content_text: string }[])
        .map((m) => m.content_text)
        .filter(hasTranslatableText)
      if (samples.length > 0) {
        const detected = await detectLanguage({ config, texts: samples })
        after(() => logTranslateUsage(accountId, conversationId, config, detected.usage))
        targetLang = detected.lang
      }
      if (!targetLang) {
        return NextResponse.json(
          { error: t('ai.customerLanguageUnknown'), code: 'language_unknown' },
          { status: 422 },
        )
      }
    }

    const { translations, usage } = await translateTexts({ config, texts: [text], targetLang })
    after(() => logTranslateUsage(accountId, conversationId, config, usage))

    const result = translations[0]
    if (!result) {
      return NextResponse.json(
        { error: t('ai.translateFailed'), code: 'translate_failed' },
        { status: 502 },
      )
    }
    return NextResponse.json({
      translated_text: result.text,
      source_lang: result.lang,
      target_lang: targetLang,
    })
  } catch (err) {
    if (err instanceof AiError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.status })
    }
    return toErrorResponse(err)
  }
}

import { NextResponse, after } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { logTranslateUsage, requireAiConfig, translateTexts } from '@/lib/ai/translate'
import { AiError } from '@/lib/ai/types'
import { getT } from '@/lib/i18n/translate'
import {
  TRANSLATE_BATCH_SIZE,
  USER_LANGUAGES,
  isTranslatableMessage,
  normalizeLang,
} from '@/lib/translation/languages'
import type { Message } from '@/types'
import { planLock } from '@/lib/plan-guard'

const t = getT('Api')

interface TranslationRow {
  message_id: string
  translated_text: string | null
  detected_source_lang: string | null
}

/**
 * POST /api/ai/translate/messages  (agent+)
 *
 * Body: { conversation_id, message_ids (max 5), target_lang }
 * Returns: { translations: [{ message_id, translated_text, detected_source_lang }] }
 *
 * Translates customer messages with the account's own provider and stores
 * the result, so each message is translated once per language. A message
 * missing from the response could not be translated; a null
 * `translated_text` means it is already in the target language.
 */
export async function POST(request: Request) {
  const locked = planLock('translation')
  if (locked) return locked

  try {
    const { supabase, accountId, userId } = await requireRole('agent')

    const body = await request.json().catch(() => null)
    const conversationId =
      typeof body?.conversation_id === 'string' ? body.conversation_id : ''
    const targetLang = normalizeLang(body?.target_lang)
    const ids: string[] = Array.isArray(body?.message_ids)
      ? [...new Set<string>(body.message_ids.filter((id: unknown) => typeof id === 'string'))]
      : []
    if (!conversationId) {
      return NextResponse.json({ error: t('ai.conversationIdRequired') }, { status: 400 })
    }
    if (
      ids.length === 0 ||
      ids.length > TRANSLATE_BATCH_SIZE ||
      !targetLang ||
      !(USER_LANGUAGES as readonly string[]).includes(targetLang)
    ) {
      return NextResponse.json({ error: t('common.invalidRequestBody') }, { status: 400 })
    }

    const userLimit = checkRateLimit(`ai-translate:${userId}`, RATE_LIMITS.aiTranslate)
    if (!userLimit.success) return rateLimitResponse(userLimit)
    const accountLimit = checkRateLimit(
      `ai-translate-acct:${accountId}`,
      RATE_LIMITS.aiTranslateAccount,
    )
    if (!accountLimit.success) return rateLimitResponse(accountLimit)

    // RLS scopes both reads to the caller's account. The service-role
    // write below only ever covers messages that came back from here.
    const [messagesResult, storedResult] = await Promise.all([
      supabase
        .from('messages')
        .select('id, sender_type, content_type, content_text')
        .eq('conversation_id', conversationId)
        .in('id', ids),
      supabase
        .from('message_translations')
        .select('message_id, translated_text, detected_source_lang')
        .eq('target_lang', targetLang)
        .in('message_id', ids),
    ])
    const readError = messagesResult.error ?? storedResult.error
    if (readError) {
      console.error('[ai/translate] read error:', readError)
      return NextResponse.json({ error: t('ai.translateFailed') }, { status: 500 })
    }

    const stored = (storedResult.data ?? []) as TranslationRow[]
    const storedIds = new Set(stored.map((r) => r.message_id))
    const pending = (
      (messagesResult.data ?? []) as Pick<
        Message,
        'id' | 'sender_type' | 'content_type' | 'content_text'
      >[]
    ).filter((m) => !storedIds.has(m.id) && isTranslatableMessage(m))
    if (pending.length === 0) return NextResponse.json({ translations: stored })

    const config = await requireAiConfig(supabase, accountId)
    const { translations, usage } = await translateTexts({
      config,
      texts: pending.map((m) => m.content_text!),
      targetLang,
    })
    after(() => logTranslateUsage(accountId, conversationId, config, usage))

    const fresh: TranslationRow[] = pending.flatMap((m, i) => {
      const result = translations[i]
      return result
        ? [{ message_id: m.id, translated_text: result.text, detected_source_lang: result.lang }]
        : []
    })

    if (fresh.length > 0) {
      // A failed save only costs a repeat translation later, so the
      // reader still gets this one.
      try {
        const { error } = await supabaseAdmin()
          .from('message_translations')
          .upsert(
            fresh.map((r) => ({
              ...r,
              conversation_id: conversationId,
              target_lang: targetLang,
            })),
            { onConflict: 'message_id,target_lang', ignoreDuplicates: true },
          )
        if (error) console.error('[ai/translate] save error:', error)
      } catch (err) {
        console.error('[ai/translate] save threw:', err)
      }
    }

    return NextResponse.json({ translations: [...stored, ...fresh] })
  } catch (err) {
    if (err instanceof AiError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.status })
    }
    return toErrorResponse(err)
  }
}

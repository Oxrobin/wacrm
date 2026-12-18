import { detectByScript, hasTranslatableText } from '@/lib/translation/languages'
import { DEFAULT_HANDOFF_MESSAGE } from './defaults'
import { detectLanguage, translateTexts } from './translate'
import type { AiConfig, AiUsage, ChatMessage } from './types'

/** Recent customer messages used to work out their language. */
const DETECT_SAMPLE = 5

/**
 * The account's handoff message in the customer's language.
 *
 * Customer text is only ever used to pick a language code, and the
 * translation call sees nothing but the account's own message, so a
 * customer can't steer what this says. Never throws: if the language is
 * unclear or the provider fails, the message goes out as written.
 */
export async function composeHandoffMessage(args: {
  config: AiConfig
  messages: ChatMessage[]
}): Promise<{ text: string; usage: (AiUsage | null)[] }> {
  const { config } = args
  const original = config.handoffMessage
  const usage: (AiUsage | null)[] = []

  const samples = args.messages
    .filter((m) => m.role === 'user' && hasTranslatableText(m.content))
    .slice(-DETECT_SAMPLE)
    .map((m) => m.content)
  if (samples.length === 0) return { text: original, usage }

  try {
    let lang = detectByScript(samples.join('\n'))
    if (!lang) {
      const detected = await detectLanguage({ config, texts: samples })
      usage.push(detected.usage)
      lang = detected.lang
    }
    const originalLang =
      original === DEFAULT_HANDOFF_MESSAGE ? 'en' : detectByScript(original)
    if (!lang || lang === originalLang) return { text: original, usage }

    const translated = await translateTexts({ config, texts: [original], targetLang: lang })
    usage.push(translated.usage)
    return { text: translated.translations[0]?.text ?? original, usage }
  } catch (err) {
    console.error('[ai handoff] could not translate the handoff message:', err)
    return { text: original, usage }
  }
}

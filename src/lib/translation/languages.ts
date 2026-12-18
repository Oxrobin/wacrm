// Language helpers shared by the inbox (client) and the translate routes
// (server). Pure functions only: no provider or database access here.

import type { Message } from '@/types';

/** Choices for "My language". Customers may write in any language. */
export const USER_LANGUAGES = [
  'zh',
  'en',
  'es',
  'pt',
  'ar',
  'fr',
  'de',
  'it',
  'ru',
  'tr',
  'ja',
  'ko',
  'hi',
  'id',
  'vi',
  'th',
] as const;

export const DEFAULT_USER_LANGUAGE = 'zh';

// Models occasionally answer with an ISO 639-2/3 code or a macro variant.
const ALIASES: Record<string, string> = {
  chi: 'zh',
  zho: 'zh',
  cmn: 'zh',
  yue: 'zh',
  eng: 'en',
  spa: 'es',
  por: 'pt',
  ara: 'ar',
  fre: 'fr',
  fra: 'fr',
  ger: 'de',
  deu: 'de',
  rus: 'ru',
};

/** 'pt-BR' → 'pt', 'zho' → 'zh'. Null when it isn't a usable code. */
export function normalizeLang(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const base = raw.trim().toLowerCase().split(/[-_]/)[0];
  if (!/^[a-z]{2,3}$/.test(base) || base === 'und') return null;
  return ALIASES[base] ?? base;
}

/** Display name of a language, e.g. ('es', 'zh') → '西班牙语'. */
export function languageName(code: string, locale: string): string {
  try {
    return (
      new Intl.DisplayNames([locale], { type: 'language' }).of(code) ?? code
    );
  } catch {
    return code;
  }
}

function stripLinks(text: string): string {
  return text.replace(/https?:\/\/\S+|\S+@\S+\.\S+/gi, ' ');
}

/** False for emoji, numbers, and bare links: nothing to translate. */
export function hasTranslatableText(text: string | null | undefined): boolean {
  return !!text && /\p{L}/u.test(stripLinks(text));
}

/**
 * Language when the script alone settles it, else null. Saves an AI call
 * for the common "already Chinese" case; deliberately says nothing about
 * scripts shared by several languages (Latin, Arabic, Cyrillic).
 */
export function detectByScript(text: string): string | null {
  const body = stripLinks(text);
  const count = (re: RegExp) => body.match(re)?.length ?? 0;
  const letters = count(/\p{L}/gu);
  if (letters === 0) return null;
  const kana = count(/[\p{Script=Hiragana}\p{Script=Katakana}]/gu);
  const hangul = count(/\p{Script=Hangul}/gu);
  const han = count(/\p{Script=Han}/gu);
  if (hangul / letters > 0.5) return 'ko';
  if (kana > 0 && (kana + han) / letters > 0.5) return 'ja';
  if (kana === 0 && han / letters > 0.5) return 'zh';
  return null;
}

/**
 * Main language of some messages, weighted by length so a stray "ok"
 * doesn't outvote a full Spanish sentence.
 */
export function dominantLanguage(
  samples: { text: string; lang: string | null }[],
): string | null {
  const weights = new Map<string, number>();
  for (const { text, lang } of samples) {
    if (!lang) continue;
    weights.set(lang, (weights.get(lang) ?? 0) + text.length);
  }
  let best: string | null = null;
  for (const [lang, weight] of weights) {
    if (best === null || weight > weights.get(best)!) best = lang;
  }
  return best;
}

/**
 * Content types whose `content_text` is the customer's own words. A
 * document's may be its file name and a location's is an address.
 */
export const TRANSLATABLE_CONTENT_TYPES = [
  'text',
  'image',
  'video',
  'interactive',
] as const;

export function isTranslatableMessage(
  m: Pick<Message, 'sender_type' | 'content_type' | 'content_text'>,
): boolean {
  return (
    m.sender_type === 'customer' &&
    (TRANSLATABLE_CONTENT_TYPES as readonly string[]).includes(
      m.content_type,
    ) &&
    hasTranslatableText(m.content_text)
  );
}

/** WhatsApp's own limit for one text message. */
export const MAX_TRANSLATE_CHARS = 4096;

/** Most messages one translate request may carry. */
export const TRANSLATE_BATCH_SIZE = 5;

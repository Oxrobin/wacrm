import type { Message } from '@/types';
import {
  TRANSLATE_BATCH_SIZE,
  detectByScript,
  dominantLanguage,
  isTranslatableMessage,
} from './languages';

export interface TranslationEntry {
  status: 'loading' | 'done' | 'error';
  /** Null once done = the message is already in the user's language. */
  text: string | null;
  lang: string | null;
}

/** Translations by `entryKey`; a language change simply misses the map. */
export type TranslationEntries = Record<string, TranslationEntry>;

export const entryKey = (targetLang: string, messageId: string) =>
  `${targetLang}:${messageId}`;

/**
 * Only this many of the newest customer messages translate by themselves,
 * so opening a long thread doesn't spend tokens on its whole history.
 * Older ones keep the "Translate" action.
 */
export const AUTO_TRANSLATE_LIMIT = 40;

/** Keeps one batch's answer within a provider's output limit. */
const BATCH_MAX_CHARS = 3000;

/** A customer message that could need translating into `targetLang`. */
export function needsTranslation(m: Message, targetLang: string): boolean {
  return (
    isTranslatableMessage(m) && detectByScript(m.content_text!) !== targetLang
  );
}

/** The next few messages to translate automatically, newest first. */
export function nextAutoBatch(
  messages: Message[],
  entries: TranslationEntries,
  targetLang: string,
): Message[] {
  const batch: Message[] = [];
  let chars = 0;
  const recent = messages
    .filter((m) => needsTranslation(m, targetLang))
    .slice(-AUTO_TRANSLATE_LIMIT)
    .reverse();
  for (const m of recent) {
    if (entries[entryKey(targetLang, m.id)]) continue;
    chars += m.content_text!.length;
    if (batch.length > 0 && chars > BATCH_MAX_CHARS) break;
    batch.push(m);
    if (batch.length === TRANSLATE_BATCH_SIZE) break;
  }
  return batch;
}

const LANGUAGE_SAMPLE = 5;

/** What the customer writes in, judging by their latest messages. */
export function customerLanguage(
  messages: Message[],
  entries: TranslationEntries,
  targetLang: string,
): { hasText: boolean; lang: string | null } {
  const recent = messages
    .filter((m) => isTranslatableMessage(m))
    .slice(-LANGUAGE_SAMPLE);
  return {
    hasText: recent.length > 0,
    lang: dominantLanguage(
      recent.map((m) => ({
        text: m.content_text!,
        lang:
          entries[entryKey(targetLang, m.id)]?.lang ??
          detectByScript(m.content_text!),
      })),
    ),
  };
}

import { describe, expect, it } from 'vitest';
import type { Message } from '@/types';
import { detectByScript, hasTranslatableText, normalizeLang } from './languages';
import {
  AUTO_TRANSLATE_LIMIT,
  customerLanguage,
  entryKey,
  nextAutoBatch,
  type TranslationEntries,
} from './queue';

function msg(id: string, text: string, over: Partial<Message> = {}): Message {
  return {
    id,
    conversation_id: 'c',
    sender_type: 'customer',
    content_type: 'text',
    content_text: text,
    status: 'sent',
    created_at: '2026-01-01T00:00:00Z',
    ...over,
  };
}

describe('language helpers', () => {
  it('normalizes codes', () => {
    expect(['pt-BR', 'zho', 'ES', 'und', 'Spanish', 3].map(normalizeLang)).toEqual([
      'pt', 'zh', 'es', null, null, null,
    ]);
  });

  it('detects only what the script settles', () => {
    expect(
      ['你好，请问 iPhone 多少钱', 'こんにちは世界', '안녕하세요', 'Hola', 'السعر'].map(detectByScript),
    ).toEqual(['zh', 'ja', 'ko', null, null]);
  });

  it('finds nothing to translate in emoji, numbers and links', () => {
    expect(['👍', '1250', 'https://a.co/b', 'ok'].map(hasTranslatableText)).toEqual([
      false, false, false, true,
    ]);
  });
});

describe('nextAutoBatch', () => {
  it('takes five of the newest untranslated customer messages', () => {
    const messages = Array.from({ length: 8 }, (_, i) => msg(`m${i}`, `hola ${i}`));
    const entries: TranslationEntries = {
      [entryKey('zh', 'm7')]: { status: 'done', text: 'x', lang: 'es' },
    };
    expect(nextAutoBatch(messages, entries, 'zh').map((m) => m.id)).toEqual([
      'm6', 'm5', 'm4', 'm3', 'm2',
    ]);
  });

  it('skips our own messages, file names, emoji, and text already in the language', () => {
    const messages = [
      msg('agent', 'Hello', { sender_type: 'agent' }),
      msg('doc', 'invoice.pdf', { content_type: 'document' }),
      msg('emoji', '👍'),
      msg('zh', '你好'),
      msg('es', 'Hola'),
    ];
    expect(nextAutoBatch(messages, {}, 'zh').map((m) => m.id)).toEqual(['es']);
  });

  it('leaves old history alone and keeps long messages in separate calls', () => {
    const messages = Array.from({ length: AUTO_TRANSLATE_LIMIT + 5 }, (_, i) =>
      msg(`m${i}`, 'hola'),
    );
    const entries: TranslationEntries = Object.fromEntries(
      messages
        .slice(5)
        .map((m) => [entryKey('zh', m.id), { status: 'done', text: 'x', lang: 'es' }]),
    );
    expect(nextAutoBatch(messages, entries, 'zh')).toEqual([]);
    const long = [msg('a', 'a'.repeat(4000)), msg('b', 'b'.repeat(4000))];
    expect(nextAutoBatch(long, {}, 'zh').map((m) => m.id)).toEqual(['b']);
  });
});

describe('customerLanguage', () => {
  it('is not swayed by a short "ok"', () => {
    const messages = [msg('1', '¿Cuánto cuesta el panel solar?'), msg('2', 'ok')];
    const entries: TranslationEntries = {
      [entryKey('zh', '1')]: { status: 'done', text: 'x', lang: 'es' },
      [entryKey('zh', '2')]: { status: 'done', text: 'y', lang: 'en' },
    };
    expect(customerLanguage(messages, entries, 'zh')).toEqual({ hasText: true, lang: 'es' });
    expect(customerLanguage([msg('3', 'Hola')], {}, 'zh')).toEqual({ hasText: true, lang: null });
    expect(customerLanguage([msg('4', '👍')], {}, 'zh').hasText).toBe(false);
  });
});

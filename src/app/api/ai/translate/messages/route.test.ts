import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  messages: [] as Record<string, unknown>[],
  stored: [] as Record<string, unknown>[],
  translateTexts: vi.fn(),
  requireAiConfig: vi.fn(),
  upsert: vi.fn(),
}))

vi.mock('next/server', () => ({
  NextResponse: {
    json: (body: unknown, init?: { status?: number }) => ({ body, status: init?.status ?? 200 }),
  },
  after: () => {},
}))
vi.mock('@/lib/auth/account', () => ({
  requireRole: async () => ({
    accountId: 'acc',
    userId: 'user',
    supabase: {
      from: (table: string) => {
        const data = table === 'messages' ? h.messages : h.stored
        const chain = { select: () => chain, eq: () => chain, in: async () => ({ data, error: null }) }
        return chain
      },
    },
  }),
  toErrorResponse: () => ({ body: {}, status: 500 }),
}))
vi.mock('@/lib/ai/translate', () => ({
  translateTexts: h.translateTexts,
  requireAiConfig: h.requireAiConfig,
  logTranslateUsage: vi.fn(),
}))
vi.mock('@/lib/ai/admin-client', () => ({
  supabaseAdmin: () => ({ from: () => ({ upsert: h.upsert }) }),
}))

import { AiError } from '@/lib/ai/types'
import { __resetRateLimitForTests } from '@/lib/rate-limit'
import { POST } from './route'

const customer = (id: string, text: string) => ({
  id,
  sender_type: 'customer',
  content_type: 'text',
  content_text: text,
})

function post(body: Record<string, unknown>) {
  return POST(
    new Request('http://t/x', {
      method: 'POST',
      body: JSON.stringify({ conversation_id: 'c', target_lang: 'zh', ...body }),
    }),
  ) as unknown as Promise<{ status: number; body: Record<string, unknown> }>
}

beforeEach(() => {
  __resetRateLimitForTests()
  h.messages = []
  h.stored = []
  h.requireAiConfig.mockResolvedValue({})
  h.upsert.mockResolvedValue({ error: null })
})

describe('POST /api/ai/translate/messages', () => {
  it('translates only what is not stored yet, and stores it', async () => {
    h.messages = [customer('a', 'Hola'), customer('b', 'Gracias')]
    h.stored = [{ message_id: 'a', translated_text: '你好', detected_source_lang: 'es' }]
    h.translateTexts.mockResolvedValue({ translations: [{ text: '谢谢', lang: 'es' }], usage: null })
    const res = await post({ message_ids: ['a', 'b'] })
    expect(h.translateTexts.mock.calls[0][0].texts).toEqual(['Gracias'])
    const fresh = { message_id: 'b', translated_text: '谢谢', detected_source_lang: 'es' }
    expect(res.body.translations).toEqual([h.stored[0], fresh])
    expect(h.upsert.mock.calls[0][0]).toEqual([
      { ...fresh, conversation_id: 'c', target_lang: 'zh' },
    ])
  })

  it('makes no AI call for messages the caller cannot see or that are stored', async () => {
    expect((await post({ message_ids: ['foreign'] })).body.translations).toEqual([])
    expect(h.requireAiConfig).not.toHaveBeenCalled()
    expect(h.upsert).not.toHaveBeenCalled()
  })

  it('leaves out, and does not store, a message the model failed on', async () => {
    h.messages = [customer('a', 'Hola')]
    h.translateTexts.mockResolvedValue({ translations: [null], usage: null })
    expect((await post({ message_ids: ['a'] })).body.translations).toEqual([])
    expect(h.upsert).not.toHaveBeenCalled()
  })

  it('still answers when saving fails', async () => {
    h.messages = [customer('a', 'Hola')]
    h.translateTexts.mockResolvedValue({ translations: [{ text: '你好', lang: 'es' }], usage: null })
    h.upsert.mockRejectedValue(new Error('down'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await post({ message_ids: ['a'] })
    expect(res.status).toBe(200)
    expect(res.body.translations).toHaveLength(1)
  })

  it('reports AI not configured with a code', async () => {
    h.messages = [customer('a', 'Hola')]
    h.requireAiConfig.mockRejectedValue(
      new AiError('no', { code: 'ai_not_configured', status: 400 }),
    )
    expect(await post({ message_ids: ['a'] })).toEqual({
      status: 400,
      body: { error: 'no', code: 'ai_not_configured' },
    })
  })

  it('rejects oversized batches and unsupported languages', async () => {
    expect((await post({ message_ids: ['1', '2', '3', '4', '5', '6'] })).status).toBe(400)
    expect((await post({ message_ids: ['1'], target_lang: 'xx' })).status).toBe(400)
  })
})

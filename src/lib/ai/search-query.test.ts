import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AiConfig } from './types'

const h = vi.hoisted(() => ({ generateReply: vi.fn() }))
vi.mock('./generate', () => ({ generateReply: h.generateReply }))

import { englishSearchQuery, looksEnglish } from './search-query'

const config = {} as AiConfig
const says = (text: string) =>
  h.generateReply.mockResolvedValue({ text, handoff: false, usage: null })

beforeEach(() => {
  h.generateReply.mockReset()
})

describe('looksEnglish', () => {
  it.each([
    'What is the price of a 9 m warehouse?',
    'Can you send me your catalogue',
  ])('yes: %s', (text) => {
    expect(looksEnglish(text)).toBe(true)
  })

  it.each([
    '¿Tienen un almacén de 9 metros?',
    'Quanto custa o inversor de 10 kW para 2 casas?',
    'Combien coûte un entrepôt de 9 mètres ?',
    'Was kostet eine Lagerhalle mit 9 Metern?',
    'Berapa harga gudang 9 meter',
    'hay stock, please',
    '有9米的仓库吗？',
  ])('no: %s', (text) => {
    expect(looksEnglish(text)).toBe(false)
  })
})

describe('englishSearchQuery', () => {
  it('returns the keywords', async () => {
    says('<think>almacén = warehouse</think>\nwarehouse warehouses 9 meters\n')
    expect((await englishSearchQuery(config, 'almacén de 9 metros')).query).toBe(
      'warehouse warehouses 9 meters',
    )
  })

  it.each(['What is the price?', '👍', '12345'])('makes no AI call for "%s"', async (text) => {
    expect((await englishSearchQuery(config, text)).query).toBeNull()
    expect(h.generateReply).not.toHaveBeenCalled()
  })

  it.each(['NONE', 'none.', ''])('treats "%s" as nothing to search', async (answer) => {
    says(answer)
    expect((await englishSearchQuery(config, 'hola')).query).toBeNull()
  })

  it('falls back quietly when the provider fails', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    h.generateReply.mockRejectedValue(new Error('timeout'))
    expect((await englishSearchQuery(config, 'almacén')).query).toBeNull()
    error.mockRestore()
  })
})

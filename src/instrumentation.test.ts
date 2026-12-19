import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ upsert: vi.fn(), result: { error: null as unknown } }))
vi.mock('@/lib/flows/admin-client', () => ({
  supabaseAdmin: () => ({
    from: () => ({
      upsert: (row: unknown) => {
        h.upsert(row)
        return { abortSignal: async () => h.result }
      },
    }),
  }),
}))

import { register } from './instrumentation'

beforeEach(() => {
  h.upsert.mockReset()
  h.result = { error: null }
  vi.stubEnv('NEXT_RUNTIME', 'nodejs')
  vi.stubEnv('NODE_ENV', 'production')
  vi.stubEnv('NEXT_PHASE', 'phase-production-server')
})
afterEach(() => {
  vi.unstubAllEnvs()
})

describe('saving the team limit at startup', () => {
  it.each([
    ['basic', 3],
    ['pro', 10],
    ['premium', null],
  ])('%s → %s', async (plan, team_limit) => {
    vi.stubEnv('NEXT_PUBLIC_PLAN', plan)
    await register()
    expect(h.upsert).toHaveBeenCalledWith({ id: true, team_limit })
  })

  it.each([
    ['NODE_ENV', 'development'],
    ['NEXT_PHASE', 'phase-production-build'],
    ['NEXT_RUNTIME', 'edge'],
  ])('leaves the database alone with %s=%s', async (name, value) => {
    vi.stubEnv(name, value)
    await register()
    expect(h.upsert).not.toHaveBeenCalled()
  })

  it('still starts when the database refuses', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    h.result = { error: new Error('no such table') }
    await expect(register()).resolves.toBeUndefined()
    error.mockRestore()
  })
})

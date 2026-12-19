import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  invite: { account_id: 'team' } as { account_id: string } | null,
  full: vi.fn<() => Promise<boolean>>(),
  rpc: vi.fn(
    async (): Promise<{ data: string | null; error: { code: string } | null }> => ({
      data: 'team',
      error: null,
    }),
  ),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'u' } } }) },
    rpc: h.rpc,
  }),
}))
vi.mock('@/lib/flows/admin-client', () => ({
  supabaseAdmin: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: h.invite, error: null }) }),
      }),
    }),
  }),
}))
vi.mock('@/lib/account/team-limit', () => ({
  isTeamFull: h.full,
  TEAM_FULL_SQLSTATE: 'PLN01',
}))

import { POST } from './route'
import { __resetRateLimitForTests } from '@/lib/rate-limit'

const redeem = () =>
  POST(new Request('http://t/', { method: 'POST' }), {
    params: Promise.resolve({ token: 'tok' }),
  })

beforeEach(() => {
  __resetRateLimitForTests()
  h.invite = { account_id: 'team' }
  vi.stubEnv('NEXT_PUBLIC_PLAN', 'basic')
})
afterEach(() => vi.unstubAllEnvs())

describe('redeeming an invitation on a plan with a team limit', () => {
  it('refuses when the team is full', async () => {
    h.full.mockResolvedValue(true)
    const res = await redeem()
    expect(res.status).toBe(403)
    expect(await res.json()).toMatchObject({ code: 'plan_required' })
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it('lets the person in when there is room', async () => {
    h.full.mockResolvedValue(false)
    expect((await redeem()).status).toBe(200)
  })

  it('reports a full team when the database refuses', async () => {
    h.full.mockResolvedValue(false)
    h.rpc.mockResolvedValueOnce({ data: null, error: { code: 'PLN01' } })
    const res = await redeem()
    expect(res.status).toBe(403)
    expect(await res.json()).toMatchObject({ code: 'plan_required' })
  })

  it('does not let anyone in when the check fails', async () => {
    h.full.mockRejectedValue(new Error('down'))
    expect((await redeem()).status).toBe(500)
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it('skips the check on premium', async () => {
    vi.stubEnv('NEXT_PUBLIC_PLAN', 'premium')
    expect((await redeem()).status).toBe(200)
    expect(h.full).not.toHaveBeenCalled()
  })
})

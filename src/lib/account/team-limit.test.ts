import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { isTeamFull } from './team-limit'

function fakeDb(counts: Record<string, number | Error>) {
  return {
    from: (table: string) => {
      const value = counts[table]
      const result =
        value instanceof Error ? { count: null, error: value } : { count: value, error: null }
      const query = {
        select: () => query,
        eq: () => query,
        is: () => query,
        gt: () => query,
        then: (done: (r: typeof result) => unknown) => Promise.resolve(result).then(done),
      }
      return query
    },
  } as unknown as SupabaseClient
}

afterEach(() => vi.unstubAllEnvs())

describe('isTeamFull', () => {
  it.each([
    ['basic', 2, 0, false],
    ['basic', 2, 1, true],
    ['basic', 3, 0, true],
    ['pro', 9, 0, false],
    ['pro', 10, 0, true],
    ['premium', 500, 50, false],
  ])('%s with %i members and %i pending → %s', async (plan, profiles, pending, full) => {
    vi.stubEnv('NEXT_PUBLIC_PLAN', plan)
    const db = fakeDb({ profiles, account_invitations: pending })
    expect(await isTeamFull(db, 'a', { countPending: true })).toBe(full)
  })

  it('ignores pending invitations when someone joins', async () => {
    vi.stubEnv('NEXT_PUBLIC_PLAN', 'basic')
    const db = fakeDb({ profiles: 2, account_invitations: 5 })
    expect(await isTeamFull(db, 'a', { countPending: false })).toBe(false)
  })

  it('throws rather than letting someone in when the count fails', async () => {
    vi.stubEnv('NEXT_PUBLIC_PLAN', 'basic')
    const db = fakeDb({ profiles: new Error('down') })
    await expect(isTeamFull(db, 'a', { countPending: false })).rejects.toThrow('down')
  })
})

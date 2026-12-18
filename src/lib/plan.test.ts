import { afterEach, describe, expect, it, vi } from 'vitest'
import { currentPlan, hasFeature, parsePlan, teamLimit, type PlanFeature } from './plan'

const PRO: PlanFeature[] = ['aiAssistant', 'translation', 'aiDrafts', 'knowledge', 'broadcasts']
const PREMIUM: PlanFeature[] = ['autoReply', 'automations', 'flows']

afterEach(() => vi.unstubAllEnvs())

describe('plan', () => {
  it('defaults to premium and rejects unknown values', () => {
    expect(parsePlan(undefined)).toBe('premium')
    expect(parsePlan(' ')).toBe('premium')
    expect(parsePlan(' Basic ')).toBe('basic')
    expect(parsePlan('bsaic')).toBeNull()
    vi.stubEnv('NEXT_PUBLIC_PLAN', undefined)
    expect(currentPlan()).toBe('premium')
  })

  it.each([
    ['basic', [], [...PRO, ...PREMIUM], 3],
    ['pro', PRO, PREMIUM, 10],
    ['premium', [...PRO, ...PREMIUM], [], null],
  ] as const)('%s has the right features and team limit', (plan, on, off, limit) => {
    vi.stubEnv('NEXT_PUBLIC_PLAN', plan)
    for (const f of on) expect(hasFeature(f), f).toBe(true)
    for (const f of off) expect(hasFeature(f), f).toBe(false)
    expect(teamLimit()).toBe(limit)
  })
})

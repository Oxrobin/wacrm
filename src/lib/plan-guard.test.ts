import { globSync, readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({ touched: vi.fn() }))
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => {
    db.touched()
    throw new Error('the database must not be used')
  },
}))

import { planLock } from './plan-guard'
import { runAutomationsForTrigger, resumeAwaitingReply } from './automations/engine'
import { dispatchInboundToFlows } from './flows/engine'
import { dispatchInboundToAiReply } from './ai/auto-reply'
import { retrieveKnowledge } from './ai/knowledge'

afterEach(() => vi.unstubAllEnvs())

// Scheduled jobs check the plan themselves, after their secret.
const CRON = /[\\/]cron[\\/]/
const GATED = ['ai', 'automations', 'flows', 'whatsapp/broadcast']

describe('API routes of paid features', () => {
  const files = GATED.flatMap((dir) => globSync(`src/app/api/${dir}/**/route.ts`)).filter(
    (f) => !CRON.test(f),
  )

  it('finds the routes', () => expect(files.length).toBeGreaterThanOrEqual(22))

  it.each(files)('%s checks the plan first in every handler', (file) => {
    const handlers = readFileSync(file, 'utf8')
      .split(/^export async function (?=GET|POST|PUT|PATCH|DELETE)/m)
      .slice(1)
    expect(handlers.length).toBeGreaterThan(0)
    for (const h of handlers) {
      expect(h).toMatch(/\) \{\s*const locked = planLock\('\w+'\)\s*if \(locked\) return locked/)
    }
  })
})

describe('planLock', () => {
  it('answers 403 only when the plan lacks the feature', async () => {
    vi.stubEnv('NEXT_PUBLIC_PLAN', 'pro')
    expect(planLock('broadcasts')).toBeNull()
    const res = planLock('flows')!
    expect(res.status).toBe(403)
    expect(await res.json()).toMatchObject({ code: 'plan_required' })
  })
})

describe('engines on a plan without the feature', () => {
  it('never reach the database', async () => {
    vi.stubEnv('NEXT_PUBLIC_PLAN', 'basic')
    await runAutomationsForTrigger({ accountId: 'a', triggerType: 'new_message_received' })
    expect(await resumeAwaitingReply({ accountId: 'a', contactId: 'c', context: {} })).toBe(false)
    const flow = await dispatchInboundToFlows({} as Parameters<typeof dispatchInboundToFlows>[0])
    expect(flow.consumed).toBe(false)
    await dispatchInboundToAiReply({} as Parameters<typeof dispatchInboundToAiReply>[0])
    expect(await retrieveKnowledge(null as never, 'a', {} as never, 'price')).toEqual([])
    expect(db.touched).not.toHaveBeenCalled()
  })
})

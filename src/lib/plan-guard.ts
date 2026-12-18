import { NextResponse } from 'next/server'
import { getT } from '@/lib/i18n/translate'
import { hasFeature, type PlanFeature } from '@/lib/plan'

const t = getT('Plan')

export function planMessage(feature: PlanFeature): string {
  return t('locked', { feature: t(`features.${feature}`) })
}

/**
 * First line of every API handler that belongs to a paid feature:
 *
 *   const locked = planLock('flows')
 *   if (locked) return locked
 *
 * plan-guard.test.ts fails when a handler under those routes misses it.
 */
export function planLock(feature: PlanFeature): NextResponse | null {
  if (hasFeature(feature)) return null
  return NextResponse.json(
    { error: planMessage(feature), code: 'plan_required' },
    { status: 403 },
  )
}

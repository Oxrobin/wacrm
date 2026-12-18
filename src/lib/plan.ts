/**
 * The plan this installation is sold on, from NEXT_PUBLIC_PLAN.
 *
 * Inlined into the browser and the server code at build time, like every
 * NEXT_PUBLIC_* value, so both always agree; changing it needs a rebuild.
 * next.config.ts refuses to build with an unknown value.
 */
export const PLANS = ['basic', 'pro', 'premium'] as const
export type Plan = (typeof PLANS)[number]

/** The lowest plan that includes each feature. */
const FEATURE_PLAN = {
  /** AI Assistant page: provider setup, playground and usage. */
  aiAssistant: 'pro',
  translation: 'pro',
  aiDrafts: 'pro',
  knowledge: 'pro',
  broadcasts: 'pro',
  /** Includes office hours, which only decide when auto-reply runs. */
  autoReply: 'premium',
  automations: 'premium',
  flows: 'premium',
} as const satisfies Record<string, Plan>

export type PlanFeature = keyof typeof FEATURE_PLAN

const TEAM_LIMIT: Record<Plan, number | null> = { basic: 3, pro: 10, premium: null }

/** Blank means the default. Null when the value is not a known plan. */
export function parsePlan(raw: string | undefined): Plan | null {
  const value = raw?.trim().toLowerCase()
  if (!value) return 'premium'
  return PLANS.find((p) => p === value) ?? null
}

export function currentPlan(): Plan {
  return parsePlan(process.env.NEXT_PUBLIC_PLAN) ?? 'premium'
}

export function hasFeature(feature: PlanFeature): boolean {
  return PLANS.indexOf(currentPlan()) >= PLANS.indexOf(FEATURE_PLAN[feature])
}

/** Most members an account may have, owner included. Null = no limit. */
export function teamLimit(): number | null {
  return TEAM_LIMIT[currentPlan()]
}

import type { SupabaseClient } from '@supabase/supabase-js'
import { teamLimit } from '@/lib/plan'

/**
 * Whether the account has no room for one more member on this plan.
 * Pending invitations count when creating an invitation, so a team can't
 * hand out more links than it has seats. Throws when the count fails:
 * callers must not let someone in on a failed check.
 */
export async function isTeamFull(
  db: SupabaseClient,
  accountId: string,
  opts: { countPending: boolean },
): Promise<boolean> {
  const limit = teamLimit()
  if (limit === null) return false

  const members = await db
    .from('profiles')
    .select('user_id', { count: 'exact', head: true })
    .eq('account_id', accountId)
  if (members.error) throw members.error
  let used = members.count ?? 0

  if (opts.countPending) {
    const pending = await db
      .from('account_invitations')
      .select('id', { count: 'exact', head: true })
      .eq('account_id', accountId)
      .is('accepted_at', null)
      .gt('expires_at', new Date().toISOString())
    if (pending.error) throw pending.error
    used += pending.count ?? 0
  }
  return used >= limit
}

/** Raised by the triggers in migration 075 when the team is full. */
export const TEAM_FULL_SQLSTATE = 'PLN01'

/**
 * Tell the database this plan's limit; its triggers enforce it there.
 * Never throws: the app must still start when the database is unreachable
 * or migration 075 is missing, and the API checks the limit either way.
 */
export async function syncTeamLimit(getDb: () => SupabaseClient): Promise<void> {
  try {
    const { error } = await getDb()
      .from('plan_limits')
      .upsert({ id: true, team_limit: teamLimit() })
      .abortSignal(AbortSignal.timeout(5000))
    if (error) throw error
  } catch (err) {
    console.error('[plan] could not save the team limit (is migration 075 applied?):', err)
  }
}

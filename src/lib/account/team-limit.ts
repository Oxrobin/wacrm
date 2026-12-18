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

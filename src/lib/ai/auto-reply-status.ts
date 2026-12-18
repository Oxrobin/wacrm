import type { SupabaseClient } from '@supabase/supabase-js'
import { OFFLINE_AFTER_MS } from '@/lib/presence'
import { isWithinOfficeHours, type AutoReplySchedule } from './office-hours'

export type AutoReplyReason =
  | 'always'
  | 'outside_hours'
  | 'office_hours'
  | 'team_online'
  | 'team_offline'

export interface AutoReplyStatus {
  /** Whether the schedule lets the bot reply right now. */
  replying: boolean
  reason: AutoReplyReason
}

/**
 * The one place that decides whether the schedule lets the bot reply, used
 * by the bot itself and by the status shown in the app.
 */
export async function getAutoReplyStatus(
  db: SupabaseClient,
  accountId: string,
  schedule: AutoReplySchedule,
  now: Date = new Date(),
): Promise<AutoReplyStatus> {
  if (schedule.autoReplyMode === 'always') return { replying: true, reason: 'always' }
  if (!isWithinOfficeHours(schedule, now)) return { replying: true, reason: 'outside_hours' }
  if (schedule.autoReplyMode === 'outside_hours') {
    return { replying: false, reason: 'office_hours' }
  }
  return (await isTeammateOnline(db, accountId, now))
    ? { replying: false, reason: 'team_online' }
    : { replying: true, reason: 'team_offline' }
}

/** Anyone online who could answer a customer; read-only viewers can't. */
async function isTeammateOnline(
  db: SupabaseClient,
  accountId: string,
  now: Date,
): Promise<boolean> {
  const [members, online] = await Promise.all([
    db
      .from('profiles')
      .select('user_id')
      .eq('account_id', accountId)
      .in('account_role', ['owner', 'admin', 'agent']),
    db
      .from('member_presence')
      .select('user_id')
      .eq('account_id', accountId)
      .eq('status', 'online')
      .gte('last_seen_at', new Date(now.getTime() - OFFLINE_AFTER_MS).toISOString()),
  ])
  const error = members.error ?? online.error
  if (error) {
    // It's office hours, so leave the chat to the team rather than guess.
    console.error('[ai auto-reply] presence lookup failed:', error)
    return true
  }
  const canReply = new Set((members.data ?? []).map((m) => m.user_id))
  return (online.data ?? []).some((p) => canReply.has(p.user_id))
}

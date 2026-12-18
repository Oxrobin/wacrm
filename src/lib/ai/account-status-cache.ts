import { hasFeature } from '@/lib/plan'

export interface AiAccountStatus {
  autoReplyOn: boolean
  /** Auto-reply is on and the office-hours schedule lets it run now. */
  replyingNow: boolean
  /** AI is set up and switched on, so drafts and translation work. */
  aiOn: boolean
}

const OFF: AiAccountStatus = { autoReplyOn: false, replyingNow: false, aiOn: false }

export const AI_ACCOUNT_STATUS_TTL_MS = 30_000

const statusCache = new Map<string, { status: AiAccountStatus; expiresAt: number }>()

export function invalidateAiAccountStatus(accountId?: string): void {
  if (accountId) statusCache.delete(accountId)
  else statusCache.clear()
}

export async function fetchAiAccountStatus(
  accountId: string,
  fetchImpl: typeof fetch = fetch,
  now: () => number = Date.now,
): Promise<AiAccountStatus> {
  if (!hasFeature('aiAssistant')) return OFF
  const cached = statusCache.get(accountId)
  if (cached && cached.expiresAt > now()) return cached.status
  try {
    const res = await fetchImpl('/api/ai/config', { cache: 'no-store' })
    if (!res.ok) return OFF
    const j = await res.json()
    const aiOn = !!(j?.configured && j?.is_active)
    const autoReplyOn = aiOn && !!j?.auto_reply_enabled
    const status = {
      aiOn,
      autoReplyOn,
      replyingNow: autoReplyOn && !!j?.auto_reply_status?.replying,
    }
    statusCache.set(accountId, { status, expiresAt: now() + AI_ACCOUNT_STATUS_TTL_MS })
    return status
  } catch {
    return OFF
  }
}

export interface AiAccountStatus {
  autoReplyOn: boolean
  /** AI is set up and switched on, so drafts and translation work. */
  aiOn: boolean
}

const OFF: AiAccountStatus = { autoReplyOn: false, aiOn: false }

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
  const cached = statusCache.get(accountId)
  if (cached && cached.expiresAt > now()) return cached.status
  try {
    const res = await fetchImpl('/api/ai/config', { cache: 'no-store' })
    if (!res.ok) return OFF
    const j = await res.json()
    const aiOn = !!(j?.configured && j?.is_active)
    const status = {
      aiOn,
      autoReplyOn: aiOn && !!j?.auto_reply_enabled,
    }
    statusCache.set(accountId, { status, expiresAt: now() + AI_ACCOUNT_STATUS_TTL_MS })
    return status
  } catch {
    return OFF
  }
}

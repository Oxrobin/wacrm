import { supabaseAdmin } from './admin-client'
import { loadAiConfig } from './config'
import { buildConversationContext } from './context'
import { retrieveKnowledge } from './knowledge'
import { generateReply } from './generate'
import { buildSystemPrompt } from './defaults'
import { buildHandoffSummary } from './handoff'
import { getAutoReplyStatus } from './auto-reply-status'
import { outOfOfficeSince } from './office-hours'
import { composeHandoffMessage } from './handoff-message'
import { logAiUsage } from './usage'
import { latestUserMessage } from './query'
import type { AiConfig, ChatMessage } from './types'
import {
  engineSendText,
  loadAccountMetaCredentials,
} from '@/lib/flows/meta-send'
import { sendTypingIndicator } from '@/lib/whatsapp/meta-api'
import { checkRateLimit, RATE_LIMITS } from '@/lib/rate-limit'
import { hasFeature } from '@/lib/plan'

interface DispatchArgs {
  /** Tenancy key — drives config, contact, and whatsapp_config lookups. */
  accountId: string
  conversationId: string
  contactId: string
  /** The account's WhatsApp config owner, used for the outbound send's
   *  audit columns (mirrors how the flow runner passes it through). */
  configOwnerUserId: string
  /** Meta's wamid of the customer message we're replying to. When set,
   *  a typing indicator (which also marks it read) is shown while the
   *  reply is generated. Optional so older callers keep working. */
  inboundMessageId?: string
}

/**
 * AI auto-reply for a freshly-arrived inbound message.
 *
 * Invoked from the WhatsApp webhook's `after()` block, only when no
 * deterministic flow consumed the message (flows win). Mirrors the flow
 * runner's contract: it owns its try/catch and NEVER throws — a failing
 * or slow LLM call must not affect the webhook's 200 to Meta.
 *
 * Eligibility gates (any → silent no-op):
 *   - AI off / auto-reply disabled for the account
 *   - the office-hours schedule leaves this moment to the team
 *   - a human agent is assigned (they own the thread)
 *   - auto-reply was disabled for this conversation (taken over, or handed
 *     off and not yet due to switch back on, see `mayResume`)
 *   - there's nothing to reply to
 *
 * When the reply cap is used up, or the model can't help, the customer
 * gets one handoff message instead of a reply and a human takes over
 * (see `handOff`).
 *
 * The 24h WhatsApp session window is inherently open here — we're
 * reacting to a customer message that just landed — so no separate
 * window check is needed.
 */
export async function dispatchInboundToAiReply(
  args: DispatchArgs,
): Promise<void> {
  if (!hasFeature('autoReply')) return
  const {
    accountId,
    conversationId,
    contactId,
    configOwnerUserId,
    inboundMessageId,
  } = args

  try {
    const db = supabaseAdmin()

    const config = await loadAiConfig(db, accountId)
    if (!config || !config.autoReplyEnabled) return

    const now = new Date()
    const status = await getAutoReplyStatus(db, accountId, config.schedule, now)
    if (!status.replying) return

    // Deterministic, user-configured responders win over the LLM — the
    // caller already excludes messages a Flow consumed. Message-level
    // automations (`new_message_received` / `keyword_match`) are
    // dispatched independently for this same inbound and may send their
    // own reply, so if the account has any active one we stand down to
    // avoid double-texting the customer. (Relationship triggers like
    // `first_inbound_message` don't count — they're not per-message
    // auto-responders.)
    const { data: autoResponders } = await db
      .from('automations')
      .select('id')
      .eq('account_id', accountId)
      .eq('is_active', true)
      .in('trigger_type', ['new_message_received', 'keyword_match'])
      .limit(1)
    if (autoResponders && autoResponders.length > 0) return

    const { data: conv, error: convErr } = await db
      .from('conversations')
      .select('assigned_agent_id, ai_autoreply_disabled, ai_reply_count, ai_handed_off_at')
      .eq('id', conversationId)
      .maybeSingle()
    if (convErr || !conv) return
    const resumeSince = conv.ai_autoreply_disabled ? mayResume(conv, config, now) : null
    if (!resumeSince) {
      if (conv.assigned_agent_id) return // a human owns this thread
      if (conv.ai_autoreply_disabled) return // handed off / turned off here
    }

    const messages = await buildConversationContext(db, conversationId)
    if (messages.length === 0) return

    // Account-wide throttle on the shared BYO key. The per-conversation
    // cap bounds one thread; this bounds a burst across many threads (a
    // marketing blast landing 200 replies at once) so we never run the
    // owner's key past the provider's rate limit. Over the limit → skip
    // the auto-reply; the inbound still sits in the inbox for a human.
    const acctLimit = checkRateLimit(
      `ai-autoreply:${accountId}`,
      RATE_LIMITS.aiAutoReplyAccount,
    )
    if (!acctLimit.success) {
      console.warn(
        `[ai auto-reply] account ${accountId} hit the per-account rate limit — skipping this inbound.`,
      )
      return
    }

    let replyCount = conv.ai_reply_count ?? 0
    if (resumeSince) {
      const { data: resumed, error: resumeErr } = await db.rpc(
        'resume_ai_after_handoff',
        {
          p_conversation_id: conversationId,
          p_period_start: resumeSince.toISOString(),
          p_handoff_agent_id: config.handoffAgentId,
        },
      )
      if (resumeErr) {
        console.error('[ai auto-reply] resume_ai_after_handoff failed:', resumeErr)
        return
      }
      if (resumed !== true) return // a human owns the thread
      replyCount = 0
    }

    // Every gate has passed — we're committed to attempting a reply, so
    // show the customer "typing…" (and mark their message read) while the
    // retrieval + LLM round trips run. Meta clears the indicator after
    // 25 s or when our reply lands, whichever is first, so there's
    // nothing to undo on the handoff / no-text path. Strictly
    // best-effort: a failed indicator must never cost us the reply.
    if (inboundMessageId) {
      await showTypingIndicator(db, accountId, inboundMessageId)
    }

    const handoffArgs: HandoffArgs = {
      ...args,
      db,
      config,
      messages,
      replyCount,
    }

    // All replies used up, so this one goes to a human without asking the
    // model for an answer. The authoritative cap check is the atomic claim
    // below (this read can race a concurrent inbound).
    if (replyCount >= config.autoReplyMaxPerConversation) {
      await handOff(handoffArgs)
      return
    }

    // Ground the reply in the account's knowledge base (best-effort).
    const knowledge = await retrieveKnowledge(
      db,
      accountId,
      config,
      latestUserMessage(messages),
      undefined,
      (usage) =>
        void logAiUsage(db, {
          accountId,
          conversationId,
          mode: 'translate',
          provider: config.provider,
          model: config.model,
          usage,
        }),
    )

    const systemPrompt = buildSystemPrompt({
      userPrompt: config.systemPrompt,
      mode: 'auto_reply',
      knowledge,
    })

    const { text, handoff, usage } = await generateReply({
      config,
      systemPrompt,
      messages,
    })

    // Record token spend on the account's BYO key. Fire-and-forget so it
    // never adds latency to the customer-facing send: `logAiUsage`
    // swallows its own errors, so the floating promise can't reject.
    // Logged regardless of handoff — the provider call happened either
    // way.
    void logAiUsage(db, {
      accountId,
      conversationId,
      mode: 'auto_reply',
      provider: config.provider,
      model: config.model,
      usage,
    })

    if (handoff || !text) {
      await handOff(handoffArgs)
      return
    }

    if (
      inboundMessageId &&
      (await hasNewerInbound(db, conversationId, inboundMessageId))
    ) {
      return
    }

    // Atomically claim a reply slot: the cap check + increment happen in
    // one UPDATE, so concurrent inbounds can never overshoot the cap. If
    // another inbound just took the last slot, `claimed` is false and this
    // message becomes the handoff; if a human took over meanwhile, `handOff`
    // does nothing. (We consume a slot slightly before the send lands —
    // fail-safe: under-reply rather than over-reply.)
    const { data: claimed, error: claimErr } = await db.rpc(
      'claim_ai_reply_slot',
      {
        conversation_id: conversationId,
        max_replies: config.autoReplyMaxPerConversation,
      },
    )
    if (claimErr) {
      // A real error here (vs. losing the cap race) is almost always a
      // deploy issue — e.g. `claim_ai_reply_slot` not EXECUTE-able by the
      // service role, or the migration not applied. Log it loudly: a
      // silent return makes "auto-reply never fires" undiagnosable.
      console.error('[ai auto-reply] claim_ai_reply_slot failed:', claimErr)
      return
    }
    if (claimed !== true) {
      await handOff(handoffArgs)
      return
    }

    await engineSendText({
      accountId,
      userId: configOwnerUserId,
      conversationId,
      contactId,
      text,
      aiGenerated: true,
    })
  } catch (err) {
    console.error('[ai auto-reply] dispatch failed:', err)
  }
}

/**
 * Whether a chat the bot handed off may be picked up again: an
 * out-of-office period has started since the handoff. Returns that start,
 * or null. Only a cheap pre-check; `resume_ai_after_handoff` re-checks it
 * atomically, and leaves the chat with the agent it was routed to once a
 * human has replied.
 *
 * A chat someone took over by hand has no `ai_handed_off_at` and stays
 * theirs. In "always" mode there are no out-of-office periods.
 */
function mayResume(
  conv: { assigned_agent_id: string | null; ai_handed_off_at: string | null },
  config: AiConfig,
  now: Date,
): Date | null {
  if (config.schedule.autoReplyMode === 'always' || !conv.ai_handed_off_at) return null
  if (conv.assigned_agent_id && conv.assigned_agent_id !== config.handoffAgentId) return null
  const since = outOfOfficeSince(config.schedule, now)
  return since && new Date(conv.ai_handed_off_at) < since ? since : null
}

interface HandoffArgs extends DispatchArgs {
  db: ReturnType<typeof supabaseAdmin>
  config: AiConfig
  messages: ChatMessage[]
  replyCount: number
}

/**
 * Stop the bot on this conversation and pass it to a human: pause it
 * (until a person resumes it or `mayResume` applies), leave an internal note, route to the configured
 * agent (null leaves it in the shared queue), and tell the customer once,
 * in their language, that a colleague will reply.
 *
 * The claim comes first and is atomic. It does nothing when a human
 * already owns the conversation, and lets only one caller send. If the
 * send then fails, the human still has the conversation, and we don't
 * risk telling the customer twice.
 */
async function handOff(args: HandoffArgs): Promise<void> {
  const { db, config, messages, accountId, conversationId } = args

  const { data: shouldSend, error } = await db.rpc('claim_ai_handoff', {
    p_conversation_id: conversationId,
    p_summary: buildHandoffSummary({ messages, replyCount: args.replyCount }),
  })
  if (error) {
    console.error('[ai auto-reply] claim_ai_handoff failed:', error)
    return
  }
  if (typeof shouldSend !== 'boolean') return

  // Assigning fires the `on_conversation_assigned` trigger, which notifies
  // the agent. Never stomp an assignment a human just made.
  if (config.handoffAgentId) {
    await db
      .from('conversations')
      .update({ assigned_agent_id: config.handoffAgentId })
      .eq('id', conversationId)
      .is('assigned_agent_id', null)
  }
  if (!shouldSend) return

  const { text, usage } = await composeHandoffMessage({ config, messages })
  for (const entry of usage) {
    void logAiUsage(db, {
      accountId,
      conversationId,
      mode: 'translate',
      provider: config.provider,
      model: config.model,
      usage: entry,
    })
  }

  // Deliberately not flagged `aiGenerated`: that would count as a reply
  // and drop the customer from the dashboard's "waiting" queue at the very
  // moment we promised them a human.
  await engineSendText({
    accountId,
    userId: args.configOwnerUserId,
    conversationId,
    contactId: args.contactId,
    text,
  })
}

async function hasNewerInbound(
  db: ReturnType<typeof supabaseAdmin>,
  conversationId: string,
  inboundMessageId: string,
): Promise<boolean> {
  const { data, error } = await db
    .from('messages')
    .select('message_id')
    .eq('conversation_id', conversationId)
    .eq('sender_type', 'customer')
    .order('created_at', { ascending: false })
    .limit(1)
  if (error || !data || data.length === 0) return false
  return data[0].message_id !== inboundMessageId
}

/**
 * Best-effort "typing…" for the inbound we're about to answer. Swallows
 * every failure (no WhatsApp config, bad token, Meta 4xx) with a warning
 * — the indicator is cosmetic, the reply is not.
 */
async function showTypingIndicator(
  db: ReturnType<typeof supabaseAdmin>,
  accountId: string,
  inboundMessageId: string,
): Promise<void> {
  try {
    const { phoneNumberId, accessToken } = await loadAccountMetaCredentials(
      db,
      accountId,
    )
    await sendTypingIndicator({
      phoneNumberId,
      accessToken,
      messageId: inboundMessageId,
    })
  } catch (err) {
    console.warn('[ai auto-reply] typing indicator failed (continuing):', err)
  }
}

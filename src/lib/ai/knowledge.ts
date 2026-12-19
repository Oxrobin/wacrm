import type { SupabaseClient } from '@supabase/supabase-js'
import type { AiConfig, AiUsage } from './types'
import { chunkText } from './chunk'
import { embedTexts, toVectorLiteral } from './embeddings'
import { englishSearchQuery } from './search-query'
import { hasFeature } from '@/lib/plan'

// ============================================================
// Knowledge base: ingest (chunk + optionally embed) and hybrid
// retrieve (semantic when an embeddings key is present, topped up with
// lexical full-text search).
// ============================================================

export interface IngestResult {
  keywordOnly: boolean
  embedError: unknown
}

const CHUNK_DELETE_BATCH = 100

interface MatchRow {
  id: string
  content: string
}

/**
 * (Re)build the chunks for one document. Re-chunks the content and —
 * when the account has an embeddings key — embeds each chunk. Runs under
 * whatever client the caller passes (service-role for ingest routes).
 */
export async function ingestDocument(
  db: SupabaseClient,
  accountId: string,
  config: Pick<AiConfig, 'embeddingsApiKey'>,
  documentId: string,
  content: string,
): Promise<IngestResult> {
  const chunks = chunkText(content)

  // Embed if a key is set, but DON'T let an embedding failure stop the
  // chunks from being stored: a failed embed must still leave the
  // document searchable lexically.
  let embeddings: number[][] | null = null
  let embedError: unknown = null
  if (config.embeddingsApiKey && chunks.length > 0) {
    try {
      embeddings = await embedTexts(config.embeddingsApiKey, chunks)
    } catch (err) {
      embedError = err
    }
  }

  const { data: previousChunks, error: listErr } = await db
    .from('ai_knowledge_chunks')
    .select('id')
    .eq('document_id', documentId)
  if (listErr) throw listErr

  if (chunks.length > 0) {
    const rows = chunks.map((content, i) => ({
      document_id: documentId,
      account_id: accountId,
      chunk_index: i,
      content,
      embedding: embeddings ? toVectorLiteral(embeddings[i]) : null,
    }))
    const { error: insErr } = await db.from('ai_knowledge_chunks').insert(rows)
    if (insErr) throw insErr
  }

  const previousIds = (previousChunks ?? []).map((row: { id: string }) => row.id)
  for (let i = 0; i < previousIds.length; i += CHUNK_DELETE_BATCH) {
    const { error: delErr } = await db
      .from('ai_knowledge_chunks')
      .delete()
      .in('id', previousIds.slice(i, i + CHUNK_DELETE_BATCH))
    if (delErr) throw delErr
  }

  return { keywordOnly: embedError !== null, embedError }
}

async function matchRows(
  db: SupabaseClient,
  fn: string,
  args: Record<string, unknown>,
): Promise<MatchRow[]> {
  const { data, error } = await db.rpc(fn, args)
  return !error && Array.isArray(data) ? (data as MatchRow[]) : []
}

/**
 * Take turns between ranked lists, best match first, so results for one
 * wording of the question can't crowd out the other's.
 */
function interleave(lists: MatchRow[][]): MatchRow[] {
  const out: MatchRow[] = []
  for (let i = 0; lists.some((list) => i < list.length); i++) {
    for (const list of lists) if (i < list.length) out.push(list[i])
  }
  return out
}

/**
 * Retrieve up to `k` knowledge excerpts relevant to `queryText`.
 *
 * Searches with the text as written and, unless it is already English,
 * with English keywords for it, so a question in another language still
 * finds English documents. `onUsage` reports that extra AI call.
 *
 * Semantic-primary when an embeddings key is configured (embed the
 * query → cosine-nearest chunks), then topped up with lexical full-text
 * matches to fill `k`. Lexical-only when there's no key. Best-effort:
 * any failure (no KB, embedding error, RPC error) degrades to fewer or
 * zero results and never throws into the draft / auto-reply path.
 */
export async function retrieveKnowledge(
  db: SupabaseClient,
  accountId: string,
  config: AiConfig,
  queryText: string,
  k = 5,
  onUsage?: (usage: AiUsage | null) => void,
): Promise<string[]> {
  if (!hasFeature('knowledge')) return []
  const query = queryText.trim()
  if (!query || k <= 0) return []

  // Skip everything when the account has no knowledge base — otherwise
  // every draft / auto-reply would pay for a query embedding + two RPCs
  // just to get []. One cheap indexed COUNT (head, no rows) instead of a
  // paid embeddings call on the hot path.
  try {
    const { count, error } = await db
      .from('ai_knowledge_chunks')
      .select('id', { count: 'exact', head: true })
      .eq('account_id', accountId)
    if (error || !count) return []
  } catch {
    return []
  }

  const english = await englishSearchQuery(config, query)
  onUsage?.(english.usage)
  const queries = english.query ? [english.query, query] : [query]

  const picked = new Map<string, string>() // id → content, preserves order

  // Semantic path.
  if (config.embeddingsApiKey) {
    try {
      const embeddings = await embedTexts(config.embeddingsApiKey, queries)
      const lists = await Promise.all(
        embeddings.map((embedding) =>
          matchRows(db, 'match_ai_knowledge_semantic', {
            p_account_id: accountId,
            p_query_embedding: toVectorLiteral(embedding),
            p_match_count: k,
          }),
        ),
      )
      for (const row of interleave(lists)) picked.set(row.id, row.content)
    } catch (err) {
      console.error('[ai knowledge] semantic retrieval failed, falling back to FTS:', err)
    }
  }

  // Lexical top-up (also the sole path when there's no embeddings key).
  if (picked.size < k) {
    try {
      const lists = await Promise.all(
        queries.map((q) =>
          matchRows(db, 'match_ai_knowledge_fts', {
            p_account_id: accountId,
            p_query: q,
            p_match_count: k,
          }),
        ),
      )
      for (const row of interleave(lists)) {
        if (!picked.has(row.id)) picked.set(row.id, row.content)
      }
    } catch (err) {
      console.error('[ai knowledge] lexical retrieval failed:', err)
    }
  }

  return Array.from(picked.values()).slice(0, k)
}

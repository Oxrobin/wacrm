"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import type { Message } from "@/types";
import {
  entryKey,
  nextAutoBatch,
  type TranslationEntries,
  type TranslationEntry,
} from "@/lib/translation/queue";

const RATE_LIMIT_PAUSE_MS = 20_000;
const MAX_RATE_LIMIT_PAUSES = 3;

type Outcome = "ok" | "rate_limited" | "failed";

interface TranslationRow {
  message_id: string;
  translated_text: string | null;
  detected_source_lang: string | null;
}

/**
 * Translations for the open thread. Stored ones load in a single query;
 * the rest are requested a few messages at a time, newest first, after
 * the thread itself has rendered.
 */
export function useMessageTranslations({
  conversationId,
  messages,
  targetLang,
  auto,
  canRequest,
}: {
  conversationId: string | undefined;
  messages: Message[];
  /** Null until the user's settings are known; nothing runs before that. */
  targetLang: string | null;
  auto: boolean;
  /** AI is on and the user's role may spend on it. */
  canRequest: boolean;
}) {
  const [entries, setEntries] = useState<TranslationEntries>({});
  // Which thread + language the stored translations were loaded for.
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  // Thread where automatic translation gave up after an error.
  const [haltedFor, setHaltedFor] = useState<string | null>(null);
  // Bumped to look for the next batch.
  const [tick, setTick] = useState(0);
  const busyRef = useRef(false);
  const pausesRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const scope =
    conversationId && targetLang ? `${targetLang}:${conversationId}` : null;

  useEffect(() => {
    if (!conversationId || !targetLang) return;
    let cancelled = false;
    pausesRef.current = 0;
    createClient()
      .from("message_translations")
      .select("message_id, translated_text, detected_source_lang")
      .eq("conversation_id", conversationId)
      .eq("target_lang", targetLang)
      .order("created_at", { ascending: false })
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) {
          console.error("Failed to load translations:", error);
          return;
        }
        setEntries((prev) => ({
          ...prev,
          ...toEntries((data ?? []) as TranslationRow[], targetLang),
        }));
        setLoadedFor(`${targetLang}:${conversationId}`);
        // Reopening a thread gives automatic translation another try.
        setHaltedFor(null);
      });
    return () => {
      cancelled = true;
    };
  }, [conversationId, targetLang]);

  useEffect(
    () => () => {
      if (timerRef.current !== null) clearTimeout(timerRef.current);
    },
    [],
  );

  const request = useCallback(
    async (batch: Message[], lang: string): Promise<Outcome> => {
      const keys = batch.map((m) => entryKey(lang, m.id));
      const mark = (entry: TranslationEntry | null) =>
        setEntries((prev) => {
          const next = { ...prev };
          for (const key of keys) {
            if (entry) next[key] = entry;
            else delete next[key];
          }
          return next;
        });
      const failure: TranslationEntry = {
        status: "error",
        text: null,
        lang: null,
      };

      mark({ status: "loading", text: null, lang: null });
      try {
        const res = await fetch("/api/ai/translate/messages", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            conversation_id: batch[0].conversation_id,
            message_ids: batch.map((m) => m.id),
            target_lang: lang,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          if (res.status === 429 || data.code === "rate_limited") {
            mark(null);
            return "rate_limited";
          }
          mark(failure);
          return "failed";
        }
        const done = toEntries(
          (data.translations ?? []) as TranslationRow[],
          lang,
        );
        setEntries((prev) => {
          const next = { ...prev };
          // Anything missing from the answer couldn't be translated.
          for (const key of keys) next[key] = done[key] ?? failure;
          return next;
        });
        return "ok";
      } catch {
        mark(failure);
        return "failed";
      }
    },
    [],
  );

  const ready = scope !== null && loadedFor === scope;
  const autoActive = ready && auto && canRequest && haltedFor !== scope;

  const batch = useMemo(
    () =>
      autoActive && targetLang
        ? nextAutoBatch(
            // While switching threads the previous one's messages linger
            // for a render.
            messages.filter((m) => m.conversation_id === conversationId),
            entries,
            targetLang,
          )
        : [],
    [autoActive, targetLang, messages, conversationId, entries],
  );

  useEffect(() => {
    // One request at a time; `tick` re-runs this when it settles.
    if (busyRef.current || batch.length === 0 || !targetLang) return;
    busyRef.current = true;
    const release = () => {
      busyRef.current = false;
      setTick((n) => n + 1);
    };
    const run = async () => {
      // Let this render finish before marking the batch as loading.
      await Promise.resolve();
      const outcome = await request(batch, targetLang);
      if (outcome === "rate_limited" && pausesRef.current < MAX_RATE_LIMIT_PAUSES) {
        pausesRef.current += 1;
        timerRef.current = setTimeout(release, RATE_LIMIT_PAUSE_MS);
        return;
      }
      if (outcome !== "ok") setHaltedFor(scope);
      release();
    };
    void run();
  }, [batch, targetLang, scope, request, tick]);

  /** Translate one message on demand. */
  const translate = useCallback(
    (message: Message) =>
      targetLang
        ? request([message], targetLang)
        : Promise.resolve<Outcome>("failed"),
    [request, targetLang],
  );

  return { entries, ready, translate };
}

function toEntries(rows: TranslationRow[], lang: string): TranslationEntries {
  return Object.fromEntries(
    rows.map((r) => [
      entryKey(lang, r.message_id),
      {
        status: "done" as const,
        text: r.translated_text,
        lang: r.detected_source_lang,
      },
    ]),
  );
}

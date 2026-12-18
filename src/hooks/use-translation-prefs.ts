"use client";

import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import {
  DEFAULT_USER_LANGUAGE,
  normalizeLang,
} from "@/lib/translation/languages";

export interface TranslationPrefs {
  autoTranslate: boolean;
  language: string;
}

/**
 * The signed-in user's translation settings. Read separately from the
 * AuthProvider's profile query on purpose: if these columns don't exist
 * yet (code deployed before migration 071), only translation is
 * unavailable instead of the whole profile failing to load.
 */
export function useTranslationPrefs() {
  const { user } = useAuth();
  const userId = user?.id;
  const [prefs, setPrefs] = useState<TranslationPrefs | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    createClient()
      .from("profiles")
      .select("auto_translate, preferred_language")
      .eq("user_id", userId)
      .maybeSingle()
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error || !data) {
          console.error("Failed to load translation settings:", error);
          setFailed(true);
          return;
        }
        setFailed(false);
        setPrefs({
          autoTranslate: data.auto_translate,
          language:
            normalizeLang(data.preferred_language) ?? DEFAULT_USER_LANGUAGE,
        });
      });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  /** Save a change. Returns an error message, or null on success. */
  const save = useCallback(
    async (next: TranslationPrefs): Promise<string | null> => {
      if (!userId) return "Not signed in";
      const { data, error } = await createClient()
        .from("profiles")
        .update({
          auto_translate: next.autoTranslate,
          preferred_language: next.language,
        })
        .eq("user_id", userId)
        .select("id");
      if (error) return error.message;
      if (!data?.length) return "Profile not found";
      setPrefs(next);
      return null;
    },
    [userId],
  );

  return { prefs, failed, save };
}

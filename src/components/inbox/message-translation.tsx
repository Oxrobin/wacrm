"use client";

import { useState } from "react";
import { Languages, Loader2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { languageName } from "@/lib/translation/languages";
import type { TranslationEntry } from "@/lib/translation/queue";

interface MessageTranslationProps {
  entry: TranslationEntry | undefined;
  /** Auto-translate is on, so a finished translation shows by itself. */
  auto: boolean;
  /** Whether this user can ask for a new translation. */
  canRequest: boolean;
  onTranslate: () => void;
}

const ACTION_CLASSES =
  "text-[11px] font-medium text-muted-foreground underline-offset-2 hover:text-foreground hover:underline";

/** Translation block under the original text of a customer message. */
export function MessageTranslation({
  entry,
  auto,
  canRequest,
  onTranslate,
}: MessageTranslationProps) {
  const t = useTranslations("Inbox.translation");
  const locale = useLocale();
  // Null until the user opens or collapses this one themselves.
  const [choice, setChoice] = useState<boolean | null>(null);
  const open = choice ?? auto;

  const requestAndOpen = () => {
    setChoice(true);
    onTranslate();
  };

  if (!entry) {
    if (!canRequest) return null;
    return (
      <button
        type="button"
        onClick={requestAndOpen}
        className={`mt-1 block ${ACTION_CLASSES}`}
      >
        {t("translate")}
      </button>
    );
  }

  if (entry.status === "loading") {
    return (
      <p className="mt-1 flex items-center gap-1 text-[11px] text-muted-foreground">
        <Loader2 className="h-3 w-3 animate-spin" />
        {t("translating")}
      </p>
    );
  }

  if (entry.status === "error") {
    return (
      <p className="mt-1 flex items-center gap-2 text-[11px] text-muted-foreground">
        {t("failed")}
        {canRequest && (
          <button
            type="button"
            onClick={requestAndOpen}
            className={ACTION_CLASSES}
          >
            {t("retry")}
          </button>
        )}
      </p>
    );
  }

  if (entry.text === null) {
    // Worth saying only to someone who asked for a translation.
    return choice ? (
      <p className="mt-1 text-[11px] text-muted-foreground">
        {t("alreadyInLanguage")}
      </p>
    ) : null;
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setChoice(true)}
        className={`mt-1 block ${ACTION_CLASSES}`}
      >
        {auto ? t("show") : t("translate")}
      </button>
    );
  }

  return (
    <div className="mt-1.5 border-t border-border pt-1.5">
      <p
        dir="auto"
        className="whitespace-pre-wrap break-words text-xs text-muted-foreground"
      >
        {entry.text}
      </p>
      <div className="mt-0.5 flex items-center gap-2 text-[10px] text-muted-foreground">
        <span className="inline-flex items-center gap-1">
          <Languages className="h-3 w-3" />
          {entry.lang
            ? t("translatedFrom", {
                language: languageName(entry.lang, locale),
              })
            : t("translated")}
        </span>
        <button
          type="button"
          onClick={() => setChoice(false)}
          className="underline-offset-2 hover:text-foreground hover:underline"
        >
          {t("hide")}
        </button>
      </div>
    </div>
  );
}

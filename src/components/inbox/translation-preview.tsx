"use client";

import { useEffect, useRef, useState } from "react";
import { Languages, Loader2, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { languageName } from "@/lib/translation/languages";

export interface PreviewState {
  status: "loading" | "ready" | "error";
  text: string;
  lang: string | null;
  error?: string;
}

interface TranslationPreviewProps {
  preview: PreviewState;
  onChange: (text: string) => void;
  onSend: () => void;
  onSendOriginal: () => void;
  onRetry: () => void;
  onClose: () => void;
}

/** What the customer will receive, shown before anything is sent. */
export function TranslationPreview({
  preview,
  onChange,
  onSend,
  onSendOriginal,
  onRetry,
  onClose,
}: TranslationPreviewProps) {
  const t = useTranslations("Inbox.composer");
  const locale = useLocale();
  const [editing, setEditing] = useState(false);
  const sendRef = useRef<HTMLButtonElement>(null);
  const editRef = useRef<HTMLTextAreaElement>(null);

  // Enter then confirms a translation the user has just read.
  useEffect(() => {
    if (preview.status === "ready") sendRef.current?.focus();
  }, [preview.status]);
  useEffect(() => {
    if (editing) editRef.current?.focus();
  }, [editing]);

  return (
    <div className="mb-2 rounded-xl border border-border bg-muted/40 p-3">
      <div className="flex items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <Languages className="h-3.5 w-3.5" />
          {preview.lang
            ? t("translatePreviewTo", {
                language: languageName(preview.lang, locale),
              })
            : t("translatePreview")}
        </p>
        <button
          type="button"
          onClick={onClose}
          aria-label={t("closePreview")}
          className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="mt-1.5" aria-live="polite">
        {preview.status === "loading" && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            {t("translatingPreview")}
          </p>
        )}
        {preview.status === "error" && (
          <div className="text-sm text-foreground">
            <p>{t("translateSendFailed")}</p>
            {preview.error && (
              <p className="mt-0.5 break-words text-xs text-muted-foreground">
                {preview.error}
              </p>
            )}
          </div>
        )}
        {preview.status === "ready" &&
          (editing ? (
            <textarea
              ref={editRef}
              dir="auto"
              value={preview.text}
              onChange={(e) => onChange(e.target.value)}
              rows={3}
              aria-label={t("translatePreview")}
              className="w-full resize-y rounded-lg border border-border bg-card px-3 py-2 text-sm text-foreground outline-none focus:border-primary/50"
            />
          ) : (
            <p
              dir="auto"
              className="max-h-40 overflow-y-auto whitespace-pre-wrap break-words text-sm text-foreground"
            >
              {preview.text}
            </p>
          ))}
      </div>

      <div className="mt-2 flex flex-wrap gap-2">
        {preview.status === "ready" && (
          <>
            <Button
              ref={sendRef}
              size="sm"
              onClick={onSend}
              disabled={!preview.text.trim()}
            >
              {t("sendTranslation")}
            </Button>
            {!editing && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => setEditing(true)}
              >
                {t("editTranslation")}
              </Button>
            )}
          </>
        )}
        {preview.status === "error" && (
          <Button size="sm" variant="outline" onClick={onRetry}>
            {t("retryTranslation")}
          </Button>
        )}
        <Button size="sm" variant="ghost" onClick={onSendOriginal}>
          {t("sendOriginal")}
        </Button>
      </div>
    </div>
  );
}

'use client';

import { useState } from 'react';
import { CircleAlert, Languages, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { useLocale, useTranslations } from 'next-intl';

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import {
  useTranslationPrefs,
  type TranslationPrefs,
} from '@/hooks/use-translation-prefs';
import {
  DEFAULT_USER_LANGUAGE,
  USER_LANGUAGES,
  languageName,
} from '@/lib/translation/languages';

/** Per-user chat translation settings. Changes save immediately. */
export function TranslationSettingsCard({ className }: { className?: string }) {
  const t = useTranslations('Settings.translation');
  const locale = useLocale();
  const { prefs, failed, save } = useTranslationPrefs();
  const [saving, setSaving] = useState(false);

  const update = async (patch: Partial<TranslationPrefs>) => {
    if (!prefs) return;
    setSaving(true);
    try {
      const message = await save({ ...prefs, ...patch });
      if (message) toast.error(t('saveFailed', { message }));
      else toast.success(t('saved'));
    } finally {
      setSaving(false);
    }
  };

  const disabled = !prefs || saving;

  return (
    <Card className={className}>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-foreground">
          <Languages className="size-4 text-muted-foreground" />
          {t('title')}
        </CardTitle>
        <CardDescription>{t('description')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {failed ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <CircleAlert className="size-4 shrink-0" />
            {t('loadFailed')}
          </p>
        ) : (
          <>
            <div className="flex items-center justify-between gap-4 rounded-md border border-border p-3">
              <div className="min-w-0">
                <p className="text-sm font-medium text-foreground">
                  {t('autoLabel')}
                </p>
                <p className="text-xs text-muted-foreground">{t('autoDesc')}</p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {saving && (
                  <Loader2 className="size-4 animate-spin text-muted-foreground" />
                )}
                <Switch
                  checked={prefs?.autoTranslate ?? true}
                  onCheckedChange={(next) => void update({ autoTranslate: next })}
                  disabled={disabled}
                  aria-label={t('autoLabel')}
                />
              </div>
            </div>

            <div className="flex items-center justify-between gap-4 rounded-md border border-border p-3">
              <div className="min-w-0">
                <p className="text-sm font-medium text-foreground">
                  {t('languageLabel')}
                </p>
                <p className="text-xs text-muted-foreground">
                  {t('languageDesc')}
                </p>
              </div>
              <Select
                value={prefs?.language ?? DEFAULT_USER_LANGUAGE}
                onValueChange={(next) => {
                  if (next) void update({ language: next });
                }}
                disabled={disabled}
              >
                <SelectTrigger aria-label={t('languageLabel')}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {USER_LANGUAGES.map((code) => (
                    <SelectItem key={code} value={code}>
                      {languageName(code, locale)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

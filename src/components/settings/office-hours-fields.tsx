'use client';

import { useEffect, useState } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import { Clock } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import type { AutoReplyStatus } from '@/lib/ai/auto-reply-status';
import {
  AUTO_REPLY_MODES,
  type AutoReplyMode,
  type AutoReplySchedule,
  type OfficeDay,
} from '@/lib/ai/office-hours';
import { listTimeZones } from '@/lib/automations/time-of-day';

/** Monday first, as indexes into the Sunday-first stored array. */
const DISPLAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
// 2024-01-07 was a Sunday; only used to get localized weekday names.
const weekdayDate = (day: number) => new Date(Date.UTC(2024, 0, 7 + day));

const STATUS_REFRESH_MS = 60_000;

export function OfficeHoursFields({
  value,
  onChange,
  disabled,
}: {
  value: AutoReplySchedule;
  onChange: (next: AutoReplySchedule) => void;
  disabled: boolean;
}) {
  const t = useTranslations('Settings.aiConfig');
  const format = useFormatter();

  const setDay = (day: number, patch: Partial<OfficeDay>) =>
    onChange({
      ...value,
      officeHours: value.officeHours.map((d, i) =>
        i === day ? { ...d, ...patch } : d,
      ),
    });

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor="ai-reply-mode">{t('replyMode')}</Label>
        <Select
          value={value.autoReplyMode}
          onValueChange={(v) =>
            v && onChange({ ...value, autoReplyMode: v as AutoReplyMode })
          }
          disabled={disabled}
        >
          <SelectTrigger id="ai-reply-mode" className="w-full">
            <SelectValue>
              {(v: AutoReplyMode) => t(`replyModes.${v}`)}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {AUTO_REPLY_MODES.map((mode) => (
              <SelectItem key={mode} value={mode}>
                {t(`replyModes.${mode}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {value.autoReplyMode !== 'always' && (
        <div className="space-y-3 rounded-md border border-border p-3">
          <div>
            <p className="text-sm font-medium text-foreground">{t('officeHours')}</p>
            <p className="text-xs text-muted-foreground">{t('officeHoursDesc')}</p>
          </div>

          <div className="space-y-2">
            <Label htmlFor="ai-office-tz">{t('officeTimeZone')}</Label>
            <Select
              value={value.officeTimeZone}
              onValueChange={(v) => v && onChange({ ...value, officeTimeZone: v })}
              disabled={disabled}
            >
              <SelectTrigger id="ai-office-tz" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {listTimeZones(value.officeTimeZone).map((zone) => (
                  <SelectItem key={zone} value={zone}>
                    {zone}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            {DISPLAY_ORDER.map((day) => {
              const hours = value.officeHours[day];
              const name = format.dateTime(weekdayDate(day), {
                weekday: 'long',
                timeZone: 'UTC',
              });
              return (
                <div
                  key={day}
                  className="flex min-h-8 flex-wrap items-center gap-3 text-sm"
                >
                  <Switch
                    checked={hours.open}
                    onCheckedChange={(open) => setDay(day, { open })}
                    disabled={disabled}
                    aria-label={name}
                  />
                  <span className="w-24 text-foreground">{name}</span>
                  {hours.open ? (
                    <div className="flex items-center gap-2">
                      <Input
                        type="time"
                        value={hours.start}
                        onChange={(e) => setDay(day, { start: e.target.value })}
                        disabled={disabled}
                        aria-label={t('opensAt', { day: name })}
                        className="w-36 shrink-0"
                      />
                      <span className="text-muted-foreground">–</span>
                      <Input
                        type="time"
                        value={hours.end}
                        onChange={(e) => setDay(day, { end: e.target.value })}
                        disabled={disabled}
                        aria-label={t('closesAt', { day: name })}
                        className="w-36 shrink-0"
                      />
                    </div>
                  ) : (
                    <span className="text-muted-foreground">{t('closed')}</span>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

/** "Now: …" line for the saved settings, refreshed every minute. */
export function AutoReplyStatusLine() {
  const t = useTranslations('Settings.aiConfig');
  const [text, setText] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const res = await fetch('/api/ai/config', { cache: 'no-store' });
        if (!res.ok) return;
        const data = await res.json();
        if (!alive) return;
        const status = data.auto_reply_status as AutoReplyStatus | undefined;
        if (!status) setText(null);
        else if (!data.is_active || !data.auto_reply_enabled) setText(t('nowStatus.off'));
        else setText(t(`nowStatus.${status.reason}`));
      } catch {
        // Keep the last known status; the next refresh tries again.
      }
    };
    void load();
    const timer = setInterval(load, STATUS_REFRESH_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [t]);

  if (!text) return null;
  return (
    <p
      role="status"
      className="flex items-center gap-2 rounded-md bg-muted/40 px-3 py-2 text-sm text-foreground"
    >
      <Clock className="h-4 w-4 shrink-0 text-muted-foreground" />
      {text}
    </p>
  );
}

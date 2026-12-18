'use client';

import { useTranslations } from 'next-intl';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

const pad = (n: number) => String(n).padStart(2, '0');
const HOURS = Array.from({ length: 24 }, (_, i) => pad(i));
const MINUTES = Array.from({ length: 12 }, (_, i) => pad(i * 5));

/**
 * 24-hour "HH:MM" picker. Used instead of `<input type="time">`, whose
 * 12- or 24-hour display follows the browser and can't be set by the page.
 */
export function TimeSelect({
  value,
  onChange,
  disabled,
  label,
}: {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  /** What the time is for; read out together with "hour" / "minute". */
  label: string;
}) {
  const t = useTranslations('Settings.aiConfig');
  const [hour, minute] = value.split(':');
  // A saved time off the 5-minute grid (e.g. 08:47) stays selectable.
  const minutes = MINUTES.includes(minute) ? MINUTES : [...MINUTES, minute].sort();

  return (
    <div className="flex shrink-0 items-center gap-1">
      <Part
        value={hour}
        options={HOURS}
        onChange={(h) => onChange(`${h}:${minute}`)}
        disabled={disabled}
        label={t('timeHour', { label })}
      />
      <span className="text-muted-foreground">:</span>
      <Part
        value={minute}
        options={minutes}
        onChange={(m) => onChange(`${hour}:${m}`)}
        disabled={disabled}
        label={t('timeMinute', { label })}
      />
    </div>
  );
}

function Part({
  value,
  options,
  onChange,
  disabled,
  label,
}: {
  value: string;
  options: string[];
  onChange: (value: string) => void;
  disabled?: boolean;
  label: string;
}) {
  return (
    <Select value={value} onValueChange={(v) => v && onChange(v)} disabled={disabled}>
      <SelectTrigger aria-label={label} className="w-16 tabular-nums">
        <SelectValue />
      </SelectTrigger>
      <SelectContent className="max-h-64 min-w-20 tabular-nums">
        {options.map((option) => (
          <SelectItem key={option} value={option}>
            {option}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

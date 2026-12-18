import { isValidTimeZone, minutesInTimeZone } from '@/lib/automations/time-of-day'
import { zonedDayKey, zonedTimeToUtc } from './usage-days'

// Pure and client-safe: shared by the bot, the API and the settings form.

export const AUTO_REPLY_MODES = [
  'always',
  'outside_hours',
  'outside_hours_or_offline',
] as const
export type AutoReplyMode = (typeof AUTO_REPLY_MODES)[number]

export interface OfficeDay {
  open: boolean
  /** "HH:MM" in the office time zone. An end of "00:00" means midnight. */
  start: string
  end: string
}

export interface AutoReplySchedule {
  autoReplyMode: AutoReplyMode
  officeTimeZone: string
  /** Seven days, Sunday first (matches `Date.getUTCDay()`). */
  officeHours: OfficeDay[]
}

/** Same defaults as migration 073: Mon–Sat 09:00–18:00, Sunday closed. */
export const DEFAULT_SCHEDULE: AutoReplySchedule = {
  autoReplyMode: 'outside_hours',
  officeTimeZone: 'Asia/Shanghai',
  officeHours: Array.from({ length: 7 }, (_, day) => ({
    open: day !== 0,
    start: '09:00',
    end: '18:00',
  })),
}

export function isAutoReplyMode(value: unknown): value is AutoReplyMode {
  return (AUTO_REPLY_MODES as readonly unknown[]).includes(value)
}

const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/

function startMinutes(day: OfficeDay): number {
  const [h, m] = day.start.split(':').map(Number)
  return h * 60 + m
}

function endMinutes(day: OfficeDay): number {
  const [h, m] = day.end.split(':').map(Number)
  return h * 60 + m || 24 * 60
}

/** Validated office hours, or null when they make no sense. */
export function parseOfficeHours(raw: unknown): OfficeDay[] | null {
  if (!Array.isArray(raw) || raw.length !== 7) return null
  const days: OfficeDay[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') return null
    const { open, start, end } = item as Record<string, unknown>
    const day: OfficeDay = { open: open === true, start: String(start), end: String(end) }
    const valid =
      CLOCK.test(day.start) && CLOCK.test(day.end) && startMinutes(day) < endMinutes(day)
    if (valid) days.push(day)
    else if (day.open) return null
    // Times don't matter on a closed day, so a blank one isn't an error.
    else days.push({ open: false, start: '09:00', end: '18:00' })
  }
  return days
}

/** Schedule from a stored row; anything unusable falls back to the default. */
export function scheduleFromRow(row: {
  auto_reply_mode?: unknown
  office_time_zone?: unknown
  office_hours?: unknown
}): AutoReplySchedule {
  return {
    autoReplyMode: isAutoReplyMode(row.auto_reply_mode)
      ? row.auto_reply_mode
      : DEFAULT_SCHEDULE.autoReplyMode,
    officeTimeZone: isValidTimeZone(row.office_time_zone)
      ? row.office_time_zone
      : DEFAULT_SCHEDULE.officeTimeZone,
    officeHours: parseOfficeHours(row.office_hours) ?? DEFAULT_SCHEDULE.officeHours,
  }
}

function weekday(dayKey: string): number {
  return new Date(`${dayKey}T00:00:00Z`).getUTCDay()
}

export function isWithinOfficeHours(schedule: AutoReplySchedule, now: Date): boolean {
  const { officeHours, officeTimeZone } = schedule
  const day = officeHours[weekday(zonedDayKey(now, officeTimeZone))]
  const minutes = minutesInTimeZone(now, officeTimeZone)
  return day.open && minutes >= startMinutes(day) && minutes < endMinutes(day)
}

/**
 * When the current out-of-office period began: the last closing time.
 * Null during office hours, or when the office never opens.
 */
export function outOfOfficeSince(schedule: AutoReplySchedule, now: Date): Date | null {
  if (isWithinOfficeHours(schedule, now)) return null
  const { officeHours, officeTimeZone } = schedule
  const today = new Date(`${zonedDayKey(now, officeTimeZone)}T00:00:00Z`)
  for (let back = 0; back <= 7; back++) {
    const date = new Date(today.getTime() - back * 86_400_000)
    const day = officeHours[date.getUTCDay()]
    if (!day.open) continue
    const closedAt = zonedTimeToUtc(
      date.toISOString().slice(0, 10),
      endMinutes(day),
      officeTimeZone,
    )
    if (closedAt <= now) return closedAt
  }
  return null
}

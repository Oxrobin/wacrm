import { describe, expect, it } from 'vitest'
import {
  DEFAULT_SCHEDULE,
  isWithinOfficeHours,
  outOfOfficeSince,
  parseOfficeHours,
  type AutoReplySchedule,
} from './office-hours'

const at = (iso: string) => new Date(iso)
const everyDay = (start: string, end: string, zone: string): AutoReplySchedule => ({
  autoReplyMode: 'outside_hours',
  officeTimeZone: zone,
  officeHours: Array.from({ length: 7 }, () => ({ open: true, start, end })),
})

describe('default hours (Shanghai, UTC+8)', () => {
  it.each([
    ['2026-12-16T00:59:00Z', false], // Wed 08:59
    ['2026-12-16T01:00:00Z', true], // Wed 09:00
    ['2026-12-16T09:59:00Z', true], // Wed 17:59
    ['2026-12-16T10:00:00Z', false], // Wed 18:00
    ['2026-12-19T03:00:00Z', true], // Sat 11:00
    ['2026-12-20T03:00:00Z', false], // Sun 11:00
    ['2026-12-20T23:00:00Z', false], // Mon 07:00 there, still Sunday in UTC
    ['2026-12-21T01:30:00Z', true], // Mon 09:30
  ])('%s → open: %s', (iso, open) => {
    expect(isWithinOfficeHours(DEFAULT_SCHEDULE, at(iso))).toBe(open)
  })

  it('treats Saturday evening to Monday morning as one period', () => {
    const satClose = at('2026-12-19T10:00:00Z')
    expect(outOfOfficeSince(DEFAULT_SCHEDULE, at('2026-12-19T12:00:00Z'))).toEqual(satClose)
    expect(outOfOfficeSince(DEFAULT_SCHEDULE, at('2026-12-20T03:00:00Z'))).toEqual(satClose)
    expect(outOfOfficeSince(DEFAULT_SCHEDULE, at('2026-12-21T00:30:00Z'))).toEqual(satClose)
    expect(outOfOfficeSince(DEFAULT_SCHEDULE, at('2026-12-21T02:00:00Z'))).toBeNull()
  })
})

describe('edge cases', () => {
  it('treats an end of 00:00 as midnight', () => {
    const s = everyDay('09:00', '00:00', 'UTC')
    expect(isWithinOfficeHours(s, at('2026-12-16T23:59:00Z'))).toBe(true)
    expect(outOfOfficeSince(s, at('2026-12-17T01:00:00Z'))).toEqual(at('2026-12-17T00:00:00Z'))
  })

  it('follows daylight saving time', () => {
    const s = everyDay('09:00', '18:00', 'Europe/Berlin')
    expect(outOfOfficeSince(s, at('2026-07-01T20:00:00Z'))).toEqual(at('2026-07-01T16:00:00Z'))
    expect(outOfOfficeSince(s, at('2026-12-01T20:00:00Z'))).toEqual(at('2026-12-01T17:00:00Z'))
  })

  it('has no period start when the office never opens', () => {
    const s = {
      ...DEFAULT_SCHEDULE,
      officeHours: DEFAULT_SCHEDULE.officeHours.map((d) => ({ ...d, open: false })),
    }
    expect(isWithinOfficeHours(s, at('2026-12-16T03:00:00Z'))).toBe(false)
    expect(outOfOfficeSince(s, at('2026-12-16T03:00:00Z'))).toBeNull()
  })

  it('finds the last close with a single open day a week', () => {
    const s = {
      ...DEFAULT_SCHEDULE,
      officeHours: DEFAULT_SCHEDULE.officeHours.map((d, i) => ({ ...d, open: i === 3 })),
    }
    expect(outOfOfficeSince(s, at('2026-12-16T00:00:00Z'))).toEqual(at('2026-12-09T10:00:00Z'))
  })
})

describe('parseOfficeHours', () => {
  const week = (patch: object) =>
    DEFAULT_SCHEDULE.officeHours.map((d, i) => (i === 1 ? { ...d, ...patch } : d))

  it('accepts a normal week and rejects impossible open days', () => {
    expect(parseOfficeHours(DEFAULT_SCHEDULE.officeHours)).toEqual(DEFAULT_SCHEDULE.officeHours)
    expect(parseOfficeHours(week({ start: '18:00', end: '09:00' }))).toBeNull()
    expect(parseOfficeHours(week({ start: '' }))).toBeNull()
    expect(parseOfficeHours(week({ end: '25:00' }))).toBeNull()
    expect(parseOfficeHours([])).toBeNull()
    expect(parseOfficeHours('x')).toBeNull()
  })

  it('ignores blank times on closed days', () => {
    expect(parseOfficeHours(week({ open: false, start: '' }))?.[1]).toEqual({
      open: false,
      start: '09:00',
      end: '18:00',
    })
  })
})

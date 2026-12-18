'use client'

import { useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'

import {
  browserTimeZone,
  loadAiChatsOutsideHours,
  type DashboardOverview,
} from '@/lib/dashboard/overview'
import { createClient } from '@/lib/supabase/client'
import { hasFeature } from '@/lib/plan'

/** Reloads whenever the overview does. Shows nothing when there's nothing to say. */
export function AiOutsideHoursHint({ data }: { data: DashboardOverview }) {
  const t = useTranslations('Dashboard.overview.team')
  const [count, setCount] = useState(0)

  useEffect(() => {
    if (!hasFeature('autoReply')) return
    let alive = true
    void loadAiChatsOutsideHours(createClient(), data.days, browserTimeZone()).then((n) => {
      if (alive) setCount(n)
    })
    return () => {
      alive = false
    }
  }, [data])

  if (count === 0) return null
  return <p className="px-2 pt-3 text-xs text-muted-foreground">{t('aiOutsideHours', { count })}</p>
}

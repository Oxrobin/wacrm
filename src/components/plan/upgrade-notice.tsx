'use client'

import type { ReactNode } from 'react'
import { useTranslations } from 'next-intl'
import { Lock } from 'lucide-react'

import { hasFeature, type PlanFeature } from '@/lib/plan'
import { cn } from '@/lib/utils'

/** Shown in place of a feature the current plan does not include. */
export function UpgradeNotice({
  feature,
  className,
}: {
  feature: PlanFeature
  className?: string
}) {
  const t = useTranslations('Plan')
  return (
    <div
      className={cn(
        'flex items-start gap-3 rounded-lg border border-border bg-muted/40 p-4',
        className,
      )}
    >
      <Lock className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
      <div className="min-w-0">
        <p className="text-sm font-medium text-foreground">{t('title')}</p>
        <p className="mt-0.5 text-sm text-muted-foreground">
          {t('locked', { feature: t(`features.${feature}`) })}
        </p>
      </div>
    </div>
  )
}

/** Renders the page only when the plan includes it. */
export function PlanGate({
  feature,
  children,
}: {
  feature: PlanFeature
  children: ReactNode
}) {
  return hasFeature(feature) ? children : <UpgradeNotice feature={feature} />
}

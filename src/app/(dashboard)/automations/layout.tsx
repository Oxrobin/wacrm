import type { ReactNode } from 'react'
import { PlanGate } from '@/components/plan/upgrade-notice'

export default function Layout({ children }: { children: ReactNode }) {
  return <PlanGate feature="automations">{children}</PlanGate>
}

export async function register() {
  // Production server only: a development server or a build often shares
  // the live database without being on its plan.
  if (
    process.env.NEXT_RUNTIME !== 'nodejs' ||
    process.env.NODE_ENV !== 'production' ||
    process.env.NEXT_PHASE === 'phase-production-build'
  ) {
    return
  }
  const { syncTeamLimit } = await import('@/lib/account/team-limit')
  const { supabaseAdmin } = await import('@/lib/flows/admin-client')
  await syncTeamLimit(supabaseAdmin)
}

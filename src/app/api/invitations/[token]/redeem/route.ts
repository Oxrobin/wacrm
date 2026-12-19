// ============================================================
// POST /api/invitations/[token]/redeem
//
// Authenticated. Caller atomically moves from their personal
// account (created at signup) to the inviter's account with the
// invite's role. Heavy lifting lives in the SECURITY DEFINER
// `redeem_invitation` RPC from migration 019.
//
// Refusal contract (from the RPC)
//   - SQLSTATE 42501 → 401 (caller not authenticated)
//   - SQLSTATE 22023 → 400 (invitation not_found / used / expired)
//   - SQLSTATE 23505 → 409 (caller's account already has data /
//     they're already in this or another shared account)
//
// Rate limit (per IP) is the same shape as peek but tighter —
// a successful redeem changes data, and the RPC's data-loss
// guard makes brute-force retries pointless past a few attempts.
// ============================================================

import { NextResponse } from "next/server";
import type { PostgrestError } from "@supabase/supabase-js";

import { hashInviteToken } from "@/lib/auth/invitations";
import {
  checkRateLimit,
  getClientIp,
  rateLimitResponse,
  RATE_LIMITS,
} from "@/lib/rate-limit";
import { createClient } from "@/lib/supabase/server";
import { getT } from "@/lib/i18n/translate";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { isTeamFull, TEAM_FULL_SQLSTATE } from "@/lib/account/team-limit";
import { teamLimit } from "@/lib/plan";

const t = getT("Api");
const tPlan = getT("Plan");

function teamFullResponse(): NextResponse {
  return NextResponse.json(
    { error: tPlan("teamFullJoin"), code: "plan_required" },
    { status: 403 },
  );
}

function rpcErrorToResponse(err: PostgrestError): NextResponse {
  if (err.code === TEAM_FULL_SQLSTATE) return teamFullResponse();
  if (err.code === "42501") {
    return NextResponse.json({ error: err.message }, { status: 401 });
  }
  if (err.code === "22023") {
    return NextResponse.json({ error: err.message }, { status: 400 });
  }
  if (err.code === "23505") {
    return NextResponse.json({ error: err.message }, { status: 409 });
  }
  console.error("[redeem] unexpected RPC error:", err);
  return NextResponse.json(
    { error: t('invitations.redeemFailed') },
    { status: 500 },
  );
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ token: string }> },
) {
  const ip = getClientIp(request);
  const limit = checkRateLimit(`redeem:${ip}`, RATE_LIMITS.invitationRedeem);
  if (!limit.success) return rateLimitResponse(limit);

  const { token } = await params;
  if (!token || typeof token !== "string") {
    return NextResponse.json(
      { error: t('invitations.missingToken') },
      { status: 400 },
    );
  }

  const supabase = await createClient();

  // The RPC checks `auth.uid()` itself, but failing fast here
  // gives a cleaner 401 without a Supabase round trip on the
  // common "user clicked the link before logging in" path.
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: t('common.unauthorized') }, { status: 401 });
  }

  const tokenHash = hashInviteToken(token);

  // The caller isn't a member yet, so RLS hides the team from them.
  if (teamLimit() !== null) {
    try {
      const admin = supabaseAdmin();
      const { data: invite, error: inviteError } = await admin
        .from("account_invitations")
        .select("account_id")
        .eq("token_hash", tokenHash)
        .maybeSingle();
      if (inviteError) throw inviteError;
      // An unknown token falls through to the RPC's own error.
      if (invite && (await isTeamFull(admin, invite.account_id, { countPending: false }))) {
        return teamFullResponse();
      }
    } catch (err) {
      console.error("[redeem] team limit check failed:", err);
      return NextResponse.json(
        { error: t('invitations.redeemFailed') },
        { status: 500 },
      );
    }
  }

  const { data: accountId, error } = await supabase.rpc("redeem_invitation", {
    p_token_hash: tokenHash,
  });

  if (error) return rpcErrorToResponse(error);

  return NextResponse.json({ ok: true, accountId });
}

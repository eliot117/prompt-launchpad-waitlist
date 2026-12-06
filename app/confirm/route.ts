import { confirmReferralToken } from "@/lib/supabase";
import { buildReferralLink, PRODUCTION_ORIGIN } from "@/lib/referral";
import { referralRewardsEnabled } from "@/lib/referral-rewards";
import { DRAFT_COPY } from "@/lib/referral-rewards-copy";
import { confirmationForm, escapeHtml, postedToken, privatePage, TOKEN_RE } from "@/lib/waitlist-pages";

export const dynamic = "force-dynamic";

/**
 * Referral-path email confirmation. GET only shows a form (mail scanners and link
 * previews prefetch GETs, and a prefetch must never burn a single-use token);
 * only an explicit POST consumes it. The personal invite link is rendered here
 * and nowhere else: it exists only after the owner of the inbox opens this page.
 *
 * Inert unless NEXT_PUBLIC_REFERRAL_REWARDS=enabled, so merging changes nothing live.
 */
function unavailable(): Response {
  return privatePage("Not available", "<p>This page isn't in use yet.</p>", 404);
}

export function GET(request: Request): Response {
  if (!referralRewardsEnabled()) return unavailable();
  const token = new URL(request.url).searchParams.get("token") ?? "";
  if (!TOKEN_RE.test(token)) return privatePage("Invalid confirmation link", "<p>Open the complete confirmation link from your Prompt Launchpad email.</p>", 400);
  return privatePage("Confirm your email", `<p>Confirm to finish. If you asked for an invite link, it appears on the next page.</p>${confirmationForm("/confirm", token, "Confirm my email")}`);
}

export async function POST(request: Request): Promise<Response> {
  if (!referralRewardsEnabled()) return unavailable();
  const token = await postedToken(request);
  if (!token) return privatePage("Invalid confirmation request", "<p>Open the confirmation link in your email and confirm.</p>", 400);
  try {
    const result = await confirmReferralToken(token);
    if (result.status === "already_used") {
      return privatePage(DRAFT_COPY.usedTitle, `<p>${escapeHtml(DRAFT_COPY.usedHelp)}</p>`);
    }
    if (result.status === "invalid" || result.status === "expired") {
      return privatePage("Confirmation link unavailable", "<p>This link is invalid or expired. Request a new confirmation link from the homepage.</p>", 400);
    }
    const link = buildReferralLink(PRODUCTION_ORIGIN, result.referralCode);
    const summary = result.summary;
    const parts: string[] = [];
    if (link) {
      parts.push(`<h2>${escapeHtml(DRAFT_COPY.confirmedLinkLabel)}</h2><p><code>${escapeHtml(link)}</code></p><p>${escapeHtml(DRAFT_COPY.confirmedHelp)}</p>`);
    }
    if (summary) {
      parts.push(`<h2>${escapeHtml(DRAFT_COPY.counterTitle)}</h2><p><strong>${escapeHtml(DRAFT_COPY.counterValue(summary.pending_months))}</strong></p><p>${escapeHtml(DRAFT_COPY.counterSubline(summary.cap_months))} ${escapeHtml(DRAFT_COPY.bonusLine())}</p><p>${escapeHtml(DRAFT_COPY.referralsCounted(summary.referrals_counted))}. ${escapeHtml(DRAFT_COPY.boost(summary.early_access_boosts))}</p>`);
      if (summary.friend_pending_months > 0) parts.push(`<p>${escapeHtml(DRAFT_COPY.friendBonus(summary.friend_pending_months))}</p>`);
    }
    parts.push(`<h2>${escapeHtml(DRAFT_COPY.termsTitle)}</h2><ul>${DRAFT_COPY.terms.map((term) => `<li>${escapeHtml(term)}</li>`).join("")}</ul><p>${escapeHtml(DRAFT_COPY.termsSentence)}</p>`);
    return privatePage(DRAFT_COPY.confirmTitle, parts.join(""));
  } catch {
    return privatePage("Confirmation temporarily unavailable", `<p>We couldn't confirm your email right now. Please try again shortly.</p>${confirmationForm("/confirm", token, "Try confirming again")}`, 503);
  }
}

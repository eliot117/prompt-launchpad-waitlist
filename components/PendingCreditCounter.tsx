import { DRAFT_COPY } from "@/lib/referral-rewards-copy";
import type { ReferralSummary } from "@/lib/referral-rewards";

/**
 * DRAFT, NOT LIVE. Not imported by any page or component.
 *
 * The pending-credit counter with Eliot's standing terms beside it. Awaiting his
 * approval of the exact wording before anything renders it. When he approves, wiring
 * is one import in components/ReferAndEarn.tsx (replacing the "rewards inactive"
 * banner line) fed by the `summary` returned from the confirm flow; the tripwire in
 * tests/referral-rewards-copy.test.mjs must be updated in the same change.
 *
 * Visual language matches ReferAndEarn (same card tones, type scale, spacing).
 */
export default function PendingCreditCounter({ summary }: { summary: ReferralSummary }) {
  return (
    <section aria-labelledby="pending-credit-title" style={{ marginTop: 28 }}>
      <div id="pending-credit-title" style={{ fontSize: 13.5, fontWeight: 600, color: "#141416" }}>
        {DRAFT_COPY.counterTitle}
      </div>
      <div style={{ marginTop: 10, background: "#ffffff", border: "1px solid #141416", borderRadius: 16, padding: "16px 18px" }}>
        <div aria-live="polite" style={{ fontSize: 28, fontWeight: 500, letterSpacing: -0.4, color: "#141416" }}>
          {DRAFT_COPY.counterValue(summary.pending_months)}
        </div>
        <p style={{ margin: "4px 0 0", fontSize: 12, fontWeight: 300, color: "#5b5f66" }}>
          {DRAFT_COPY.counterSubline(summary.cap_months)} {DRAFT_COPY.bonusLine()}
        </p>
        <p style={{ margin: "12px 0 0", fontSize: 13, fontWeight: 500, color: "#003a42" }}>
          {DRAFT_COPY.referralsCounted(summary.referrals_counted)} · {DRAFT_COPY.boost(summary.early_access_boosts)}
        </p>
        <p style={{ margin: "4px 0 0", fontSize: 12, fontWeight: 300, color: "#5b5f66" }}>{DRAFT_COPY.boostExplainer}</p>
        {summary.friend_pending_months > 0 ? (
          <p style={{ margin: "12px 0 0", fontSize: 12, fontWeight: 300, color: "#5b5f66" }}>
            {DRAFT_COPY.friendBonus(summary.friend_pending_months)}
          </p>
        ) : null}
      </div>
      <div style={{ marginTop: 14 }}>
        <div style={{ fontSize: 12, fontWeight: 600, color: "#141416" }}>{DRAFT_COPY.termsTitle}</div>
        <ul style={{ margin: "6px 0 0", paddingLeft: 18, fontSize: 12, fontWeight: 300, color: "#5b5f66" }}>
          {DRAFT_COPY.terms.map((term) => (
            <li key={term}>{term}</li>
          ))}
        </ul>
        <p style={{ margin: "6px 0 0", fontSize: 11.5, fontWeight: 300, color: "#5b5f66" }}>{DRAFT_COPY.termsSentence}</p>
      </div>
    </section>
  );
}

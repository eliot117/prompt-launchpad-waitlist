/**
 * DRAFT COPY, NOT LIVE.
 *
 * Wording for the pending-credit counter and the standing terms, written to
 * Eliot's rules and awaiting his sign-off:
 *   - plain "free" wording that matches the live referral card: 1 month free per
 *     confirmed friend, a one-time 2-month bonus at 10 so the total is 12 months free,
 *     and 1 month free for the friend when they subscribe;
 *   - the free months are the only reward: no other perk is offered or implied;
 *   - standing terms beside the counter: not cash, non-transferable, revocable for
 *     fraud or if a referral is later removed, honored at launch.
 *
 * Nothing live renders this copy. Only the unwired components/PendingCreditCounter.tsx
 * imports it. The existing "rewards inactive" banner in components/ReferAndEarn.tsx
 * stays exactly as it is until Eliot approves the wording and flips it himself.
 * tests/referral-rewards-copy.test.mjs enforces the wording rules and the import
 * allowlist.
 */
import { REFERRAL_PROGRAM } from "./referral-rewards.ts";

const months = (n: number) => `${n} ${n === 1 ? "month" : "months"}`;

export const FREE_MONTHS_PHRASE = "free when plans open";

/** The four standing terms, in the order Eliot listed them. */
export const STANDING_TERMS = ["Not cash", "Non-transferable", "Revocable for fraud or if a referral is later removed", "Honored at launch"] as const;

export const TERMS_SENTENCE =
  "Free months are not cash, can't be transferred, and can be revoked if a referral turns out to be fraudulent or is later removed. They are honored at launch, when plans open. Nothing is charged or applied today.";

export const DRAFT_COPY = {
  counterTitle: "Your free months",
  counterValue: (pending: number) => `${months(pending)} free, pending`,
  counterSubline: (cap: number = REFERRAL_PROGRAM.referrerMonthsCap) =>
    `Free months are honored when plans open. Up to ${months(cap)} free in total.`,
  perReferral: (per: number = REFERRAL_PROGRAM.referrerMonthsPerReferral) =>
    `Each friend who confirms their email earns you ${months(per)} free.`,
  bonusLine: (
    bonus: number = REFERRAL_PROGRAM.referrerBonusMonths,
    at: number = REFERRAL_PROGRAM.referrerBonusReferrals,
    total: number = REFERRAL_PROGRAM.referrerMonthsCap,
  ) => `Reach ${at} confirmed friends and a one-time ${months(bonus)} bonus makes it ${months(total)} free in total.`,
  referralsCounted: (n: number) => `${n} ${n === 1 ? "friend" : "friends"} confirmed`,
  friendBonus: (n: number = REFERRAL_PROGRAM.friendMonths) =>
    `You joined through a friend's invite, so you get ${months(n)} free when you subscribe.`,
  termsTitle: "Terms",
  terms: STANDING_TERMS,
  termsSentence: TERMS_SENTENCE,
} as const;

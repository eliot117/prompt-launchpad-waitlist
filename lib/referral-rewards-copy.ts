/**
 * DRAFT COPY, NOT LIVE.
 *
 * Wording for the pending-credit counter, the standing terms and the confirm-gated
 * invite request, written to Eliot's rules and awaiting his sign-off:
 *   - plain "free" wording that matches the live referral card: 1 month free per
 *     confirmed friend, a one-time 2-month bonus at 10 so the total is 12 months free,
 *     and 1 month free for the friend when they subscribe;
 *   - the free months are the only reward: no other perk is offered or implied;
 *   - standing terms beside the counter: not cash, non-transferable, revocable for
 *     fraud or if a referral is later removed, honored at launch.
 *
 * Nothing live renders this copy. It is imported only by flag-gated surfaces
 * (components/InviteLinkRequest.tsx, app/confirm/route.ts) and the unwired
 * components/PendingCreditCounter.tsx, all inert unless
 * NEXT_PUBLIC_REFERRAL_REWARDS=enabled. The existing "rewards inactive" banner in
 * components/ReferAndEarn.tsx stays exactly as it is until Eliot approves the
 * wording and flips it himself. tests/referral-rewards-copy.test.mjs enforces the
 * wording rules and the import allowlist.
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

  // Confirm-gated invite request.
  inviteTitle: "Get your personal invite link",
  inviteHelp: "Confirm your email first. We'll send a confirmation link, and your invite link appears once you click it.",
  inviteButton: "Email me a confirmation link",
  invitePending: "Sending…",
  // Deliberately identical whether or not the address is already known.
  inviteSent: "If that address can receive mail, a confirmation link is on its way. Your invite link appears after you click it.",

  // For a friend who signed up through an invite link. NOT wired anywhere: the only
  // place it could appear is the status line under the locked footer form, so it
  // waits for Eliot's decision (see the PR notes).
  referredSignupAccepted:
    "Thanks! Your signup request has been received. If you came through a friend's invite link, check your inbox: confirming your email is what makes their referral count.",

  // /confirm page.
  confirmTitle: "Email confirmed",
  confirmedLinkLabel: "Your personal invite link",
  confirmedHelp: "Share it with friends. Each one who confirms their own email earns you 1 month free.",
  usedTitle: "This confirmation link was already used",
  usedHelp: "For your privacy it won't show your invite link again. Request a new confirmation link from the homepage.",
} as const;

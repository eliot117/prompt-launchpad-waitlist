/**
 * Referral rewards: the one TypeScript home for program amounts and the feature flag.
 *
 * The database is the source of truth for what is actually granted
 * (waitlist_program_settings). These constants exist only so static copy can say
 * "1 month per referral, up to 12" without a round trip, and
 * tests/referral-rewards-database.test.mjs fails if they ever drift from the
 * seeded database values. Change an amount in both places; nowhere else.
 */
export const REFERRAL_PROGRAM = {
  /** Months of credit the referrer earns per confirmed referral. */
  referrerMonthsPerReferral: 1,
  /** Cap on the months a referrer can earn from referrals in total. */
  referrerMonthsCap: 12,
  /** Months of credit the referred friend receives (mirrors the referrer's mechanism). */
  friendMonths: 1,
  /** One-time bonus months when the referrer reaches `referrerBonusReferrals` live referrals (10 x 1 + 2 = the 12 cap). */
  referrerBonusMonths: 2,
  referrerBonusReferrals: 10,
} as const;

/**
 * Master switch for everything referral-rewards on the website: background email
 * confirmation on the homepage, the personal invite link and the post-signup
 * "confirm your email" message. Off unless the build sets
 * NEXT_PUBLIC_REFERRAL_REWARDS=enabled, so merging this code changes nothing live.
 */
export function referralRewardsEnabled(): boolean {
  return process.env.NEXT_PUBLIC_REFERRAL_REWARDS === "enabled";
}

export type ReferralSummary = {
  referrals_counted: number;
  pending_months: number;
  friend_pending_months: number;
  cap_months: number;
  months_per_referral: number;
  friend_months: number;
};

/** Defensive parse of the gateway summary: anything malformed becomes null. */
export function parseReferralSummary(value: unknown): ReferralSummary | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const keys = ["referrals_counted", "pending_months", "friend_pending_months", "cap_months", "months_per_referral", "friend_months"] as const;
  const out: Partial<ReferralSummary> = {};
  for (const key of keys) {
    const n = record[key];
    if (typeof n !== "number" || !Number.isInteger(n) || n < 0 || n > 1_000_000) return null;
    out[key] = n;
  }
  return out as ReferralSummary;
}

import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile, readdir } from "node:fs/promises";
import { DRAFT_COPY, CREDIT_PHRASE, STANDING_TERMS, TERMS_SENTENCE } from "../lib/referral-rewards-copy.ts";
import { REFERRAL_PROGRAM, parseReferralSummary, referralRewardsEnabled } from "../lib/referral-rewards.ts";
import { EMAIL_TERMS } from "../supabase/functions/waitlist/handler.ts";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");
function strings(value, out = []) {
  if (typeof value === "string") out.push(value);
  else if (typeof value === "function") strings(value.length ? value(1) : value(), out);
  else if (Array.isArray(value)) value.forEach((v) => strings(v, out));
  else if (value && typeof value === "object") Object.values(value).forEach((v) => strings(v, out));
  return out;
}

test("draft copy follows Eliot's wording rules: credit toward first paid months, never 'free month'", () => {
  const all = [...strings(DRAFT_COPY), ...strings(DRAFT_COPY.counterValue(0)), ...strings(DRAFT_COPY.counterValue(2))].join("\n");
  assert.doesNotMatch(all, /free (month|months|trial|access|subscription)|months? free/i);
  assert.equal(CREDIT_PHRASE, "credit toward your first paid months when plans open");
  for (const sentence of [DRAFT_COPY.perReferral(), DRAFT_COPY.friendBonus()]) assert.ok(sentence.includes(CREDIT_PHRASE), sentence);
  assert.ok(DRAFT_COPY.counterSubline().toLowerCase().includes("credit toward your first paid months when plans open"));
});

test("standing terms are exactly Eliot's four, in order, and the sentence covers each", () => {
  assert.deepEqual([...STANDING_TERMS], ["Not cash", "Non-transferable", "Revocable for fraud", "Honored at launch"]);
  assert.match(TERMS_SENTENCE, /not cash/i); assert.match(TERMS_SENTENCE, /can't be transferred/i);
  assert.match(TERMS_SENTENCE, /revoked .*fraudulent/i); assert.match(TERMS_SENTENCE, /honored at launch/i);
});

test("amounts shown in copy come from the single constants block", () => {
  assert.match(DRAFT_COPY.counterSubline(), new RegExp(`Up to ${REFERRAL_PROGRAM.referrerMonthsCap} months`));
  assert.match(DRAFT_COPY.perReferral(), new RegExp(`adds ${REFERRAL_PROGRAM.referrerMonthsPerReferral} month of`));
  assert.match(DRAFT_COPY.bonusLine(), new RegExp(`${REFERRAL_PROGRAM.referrerBonusReferrals} confirmed friends.*${REFERRAL_PROGRAM.referrerBonusMonths} months bonus`));
  assert.ok(!/free month/i.test(DRAFT_COPY.bonusLine()));
  assert.equal(REFERRAL_PROGRAM.referrerMonthsPerReferral * REFERRAL_PROGRAM.referrerBonusReferrals + REFERRAL_PROGRAM.referrerBonusMonths, REFERRAL_PROGRAM.referrerMonthsCap, '10 x 1 + 2 = 12');
  assert.equal(DRAFT_COPY.counterValue(1), "1 month pending"); assert.equal(DRAFT_COPY.counterValue(3), "3 months pending");
  assert.deepEqual([REFERRAL_PROGRAM.referrerMonthsPerReferral, REFERRAL_PROGRAM.referrerMonthsCap], [1, 12]);
});

test("email terms and website terms say the same thing", () => {
  for (const phrase of ["not cash", "can't be transferred", "can be revoked", "fraudulent", "honored at launch", "nothing is charged"]) {
    assert.ok(EMAIL_TERMS.toLowerCase().includes(phrase), `email: ${phrase}`);
  }
  assert.ok(!/free month/i.test(EMAIL_TERMS));
});

test("the feature flag defaults to off and only the exact value turns it on", () => {
  const saved = process.env.NEXT_PUBLIC_REFERRAL_REWARDS;
  try {
    delete process.env.NEXT_PUBLIC_REFERRAL_REWARDS; assert.equal(referralRewardsEnabled(), false);
    for (const value of ["", "1", "true", "ENABLED", "yes"]) { process.env.NEXT_PUBLIC_REFERRAL_REWARDS = value; assert.equal(referralRewardsEnabled(), false, value); }
    process.env.NEXT_PUBLIC_REFERRAL_REWARDS = "enabled"; assert.equal(referralRewardsEnabled(), true);
  } finally { if (saved === undefined) delete process.env.NEXT_PUBLIC_REFERRAL_REWARDS; else process.env.NEXT_PUBLIC_REFERRAL_REWARDS = saved; }
});

test("summary parser rejects anything malformed", () => {
  const good = { referrals_counted: 1, pending_months: 1, friend_pending_months: 0, early_access_boosts: 1, cap_months: 12, months_per_referral: 1, friend_months: 1 };
  assert.deepEqual(parseReferralSummary(good), good);
  for (const bad of [null, [], "x", {}, { ...good, pending_months: "1" }, { ...good, pending_months: -1 }, { ...good, cap_months: 1.5 }, { ...good, early_access_boosts: 1e9 }]) {
    assert.equal(parseReferralSummary(bad), null);
  }
});

test("TRIPWIRE: nothing live renders the draft copy, and the live 'rewards inactive' text is untouched", async () => {
  // Step 5 (Eliot approves exact wording, then flips the live banner) must update this test deliberately.
  const allowedImporters = new Set(["components/InviteLinkRequest.tsx", "components/PendingCreditCounter.tsx", "app/confirm/route.ts"]);
  const importers = [];
  for (const dir of ["app", "components"]) {
    const entries = await readdir(new URL(`../${dir}/`, import.meta.url), { recursive: true });
    for (const entry of entries.filter((e) => /\.(ts|tsx)$/.test(e))) {
      const path = `${dir}/${entry.replaceAll("\\", "/")}`;
      if ((await read(path)).includes("referral-rewards-copy")) importers.push(path);
    }
  }
  for (const path of importers) assert.ok(allowedImporters.has(path), `${path} imports the DRAFT copy but is not on the allowlist`);
  for (const path of ["components/PendingCreditCounter.tsx"]) {
    const importedBy = [];
    for (const dir of ["app", "components"]) {
      for (const entry of (await readdir(new URL(`../${dir}/`, import.meta.url), { recursive: true })).filter((e) => /\.(ts|tsx)$/.test(e))) {
        const p = `${dir}/${entry.replaceAll("\\", "/")}`;
        if (p !== path && /PendingCreditCounter/.test(await read(p))) importedBy.push(p);
      }
    }
    assert.deepEqual(importedBy, [], "PendingCreditCounter is a draft and must not be wired in yet");
  }
  const refer = await read("components/ReferAndEarn.tsx");
  assert.ok(refer.includes("Referral rewards are currently inactive. Signups can record an invite source, but do not earn reward credits."));
  const page = await read("app/page.tsx");
  assert.ok(page.includes("referralRewardsEnabled() ? <InviteLinkRequest /> : undefined"), "invite gate stays behind the flag");
  assert.ok(page.includes("const referralLink = null;"), "no personal link is ever shown on the homepage");
  for (const pagePath of ["app/about/page.tsx", "app/how-it-works/page.tsx", "app/privacy/page.tsx"]) {
    assert.match(await read(pagePath), /inactive/, `${pagePath} still says rewards are inactive`);
  }
});

test("the homepage's plain signup path is unchanged: no invite or referral-reward call in the footer form handler", async () => {
  const page = await read("app/page.tsx");
  const start = page.indexOf("const onSubmit = useCallback");
  const end = page.indexOf("const validationMessage");
  const handler = page.slice(start, end);
  assert.ok(handler.includes("await joinWaitlist(canonicalEmail, ref, PRODUCTION_ORIGIN, website);"));
  assert.ok(handler.includes("setStatusMessage(SIGNUP_ACCEPTED_MESSAGE);"));
  assert.doesNotMatch(handler, /requestInviteLink|referralRewardsEnabled|DRAFT_COPY/);
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile, readdir } from "node:fs/promises";
import { DRAFT_COPY, STANDING_TERMS, TERMS_SENTENCE } from "../lib/referral-rewards-copy.ts";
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

test("draft copy uses plain free-month wording that matches the live card, and offers no other perk", () => {
  const all = [...strings(DRAFT_COPY), ...strings(DRAFT_COPY.counterValue(0)), ...strings(DRAFT_COPY.counterValue(2))].join("\n");
  assert.match(DRAFT_COPY.perReferral(), /earns you 1 month free/);
  assert.match(DRAFT_COPY.friendBonus(), /1 month free when you subscribe/);
  assert.match(DRAFT_COPY.counterSubline(), /Up to 12 months free in total/);
  assert.match(DRAFT_COPY.bonusLine(), /10 confirmed friends and a one-time 2 months bonus makes it 12 months free in total/);
  assert.doesNotMatch(all, /queue|boost|early[- ]access|earlier access|first paid months|credit toward/i);
});

test("standing terms are exactly Eliot's three, in order, and the sentence covers each", () => {
  assert.deepEqual([...STANDING_TERMS], ["Not cash", "Non-transferable", "Honored at launch"]);
  assert.match(TERMS_SENTENCE, /not cash/i); assert.match(TERMS_SENTENCE, /can't be transferred/i);
  assert.match(TERMS_SENTENCE, /honored at launch/i);
  // Eliot dropped the public "revocable" term: it must not reappear in the terms.
  assert.doesNotMatch(TERMS_SENTENCE + STANDING_TERMS.join(" "), /revoc|fraud|later removed/i);
});

test("amounts shown in copy come from the single constants block", () => {
  assert.match(DRAFT_COPY.counterSubline(), new RegExp(`Up to ${REFERRAL_PROGRAM.referrerMonthsCap} months free`));
  assert.match(DRAFT_COPY.perReferral(), new RegExp(`earns you ${REFERRAL_PROGRAM.referrerMonthsPerReferral} month free`));
  assert.match(DRAFT_COPY.bonusLine(), new RegExp(`${REFERRAL_PROGRAM.referrerBonusReferrals} confirmed friends.*${REFERRAL_PROGRAM.referrerBonusMonths} months bonus`));
  assert.equal(REFERRAL_PROGRAM.referrerMonthsPerReferral * REFERRAL_PROGRAM.referrerBonusReferrals + REFERRAL_PROGRAM.referrerBonusMonths, REFERRAL_PROGRAM.referrerMonthsCap, '10 x 1 + 2 = 12');
  assert.equal(DRAFT_COPY.counterValue(1), "1 month free, pending"); assert.equal(DRAFT_COPY.counterValue(3), "3 months free, pending");
  assert.deepEqual([REFERRAL_PROGRAM.referrerMonthsPerReferral, REFERRAL_PROGRAM.referrerMonthsCap], [1, 12]);
});

test("email terms and website terms say the same thing", () => {
  for (const phrase of ["not cash", "can't be transferred", "honored at launch", "nothing is charged"]) {
    assert.ok(EMAIL_TERMS.toLowerCase().includes(phrase), `email: ${phrase}`);
  }
  assert.ok(!/revoc|fraud|later removed/i.test(EMAIL_TERMS), "email must not promise revocation");
  assert.ok(!/queue|boost|early[- ]access|earlier access/i.test(EMAIL_TERMS));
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
  const good = { referrals_counted: 1, pending_months: 1, friend_pending_months: 0, cap_months: 12, months_per_referral: 1, friend_months: 1 };
  assert.deepEqual(parseReferralSummary(good), good);
  for (const bad of [null, [], "x", {}, { ...good, pending_months: "1" }, { ...good, pending_months: -1 }, { ...good, cap_months: 1.5 }]) {
    assert.equal(parseReferralSummary(bad), null);
  }
});

test("TRIPWIRE: nothing live renders the draft copy, and the homepage 'rewards inactive' banner stays removed", async () => {
  // The homepage banner was removed at Eliot's request, and the about / how-it-works / privacy pages were
  // corrected to describe the live confirmation email and the approved free-month terms.
  const allowedImporters = new Set(["components/PendingCreditCounter.tsx"]);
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
  // Eliot asked for the homepage "rewards currently inactive" banner to be removed (switches are live).
  assert.ok(!refer.includes("Referral rewards are currently inactive"));
  const page = await read("app/page.tsx");
  // With the flag off no personal link is ever shown: only a confirmed code becomes one.
  assert.ok(page.includes("const referralLink = referralRewardsEnabled() ? buildReferralLink(PRODUCTION_ORIGIN, inviteCode) : null;"));
  for (const pagePath of ["app/about/page.tsx", "app/how-it-works/page.tsx", "app/privacy/page.tsx"]) {
    const text = await read(pagePath);
    assert.doesNotMatch(text, /currently inactive|credits are inactive|no automated confirmation|without verifying inbox ownership/, `${pagePath} still carries the old inactive / no-email copy`);
    assert.match(text, /honored at launch/, `${pagePath} should state that free months are honored at launch`);
  }
});

test("the homepage signup handler still makes one join call; only the thank-you line depends on the flag", async () => {
  const page = await read("app/page.tsx");
  const start = page.indexOf("const onSubmit = useCallback");
  const end = page.indexOf("const validationMessage");
  const handler = page.slice(start, end);
  assert.ok(handler.includes("await joinWaitlist(canonicalEmail, ref, PRODUCTION_ORIGIN, website);"));
  assert.ok(handler.includes("setStatusMessage(referralRewardsEnabled() ? SIGNUP_CONFIRM_MESSAGE : SIGNUP_ACCEPTED_MESSAGE);"));
  assert.doesNotMatch(handler, /requestInviteLink|confirmReferralToken|DRAFT_COPY/);
});

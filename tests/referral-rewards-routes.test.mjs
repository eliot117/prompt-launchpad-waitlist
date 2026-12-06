import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile, access } from "node:fs/promises";

process.env.NEXT_PUBLIC_SUPABASE_URL = "https://fixture.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "test-publishable-placeholder";
const api = await import("../lib/supabase.ts");
const invite = await import("../lib/personal-invite.ts");
const { buildReferralLink, PRODUCTION_ORIGIN } = await import("../lib/referral.ts");

const token = "a".repeat(64);
const summary = { referrals_counted: 2, pending_months: 2, friend_pending_months: 1, cap_months: 12, months_per_referral: 1, friend_months: 1 };
const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");
function memoryStorage() {
  const data = new Map();
  return { getItem: (k) => (data.has(k) ? data.get(k) : null), setItem: (k, v) => data.set(k, String(v)), data };
}

test("there is no /confirm page and no separate invite-request box", async () => {
  await assert.rejects(access(new URL("../app/confirm/route.ts", import.meta.url)));
  await assert.rejects(access(new URL("../components/InviteLinkRequest.tsx", import.meta.url)));
  assert.equal(api.requestInviteLink, undefined);
});

test("the confirmation link is read only from an exact #confirm=<64 hex> fragment", () => {
  assert.equal(invite.confirmTokenFromHash(`#confirm=${token}`), token);
  for (const bad of ["", "#", `#confirm=${token}x`, `#confirm=${"A".repeat(64)}`, "#confirm=short", `?confirm=${token}`, `#ref=x&confirm=${token}`]) {
    assert.equal(invite.confirmTokenFromHash(bad), null, bad);
  }
});

test("only a well-formed proven code is saved, and storage failures never break the page", () => {
  const store = memoryStorage();
  const get = () => store;
  assert.equal(invite.savedInviteCode(get), null);
  invite.saveInviteCode("bad code&x=1", get);
  assert.equal(invite.savedInviteCode(get), null);
  invite.saveInviteCode("ABCD2345", get);
  assert.equal(invite.savedInviteCode(get), "ABCD2345");
  store.data.set(invite.INVITE_KEY, "<script>");
  assert.equal(invite.savedInviteCode(get), null, "a tampered value is ignored");
  // Blocked storage throws on access itself (SecurityError), not only on getItem.
  const blocked = () => { throw new Error("SecurityError"); };
  assert.equal(invite.savedInviteCode(blocked), null);
  assert.doesNotThrow(() => invite.saveInviteCode("ABCD2345", blocked));
  // With no window at all (server render), the default getter fails safely too.
  assert.equal(invite.savedInviteCode(), null);
  assert.equal(buildReferralLink(PRODUCTION_ORIGIN, "ABCD2345"), "https://prompt-launchpad-waitlist.vercel.app/?ref=ABCD2345");
});

test("homepage: background confirm is flag-gated, strips the token, and feeds the existing invite row and share buttons", async () => {
  const page = await read("app/page.tsx");
  const effect = page.slice(page.indexOf("Confirmation emails link to /#confirm="), page.indexOf("const refreshCount"));
  assert.match(effect, /if \(!referralRewardsEnabled\(\)\) return;/);
  assert.match(effect, /confirmTokenFromHash\(window\.location\.hash\)/);
  assert.ok(effect.indexOf("history.replaceState") < effect.indexOf("confirmReferralToken(token)"), "token leaves the address bar before the request");
  assert.match(effect, /if \(!result\.referralCode\) return;/);
  assert.doesNotMatch(effect, /cancelled/, "StrictMode: a cleanup flag would drop the only result of a single-use token");
  assert.doesNotMatch(effect, /\blocalStorage\b/, "storage is only touched inside the helpers' try");
  assert.ok(page.includes("const referralLink = referralRewardsEnabled() ? buildReferralLink(PRODUCTION_ORIGIN, inviteCode) : null;"));
  assert.ok(page.includes("<ReferAndEarn referralLink={referralLink} />"));
  assert.ok(page.includes("<SignupsRoadmap totalSignups={totalSignups} referralLink={referralLink} />"));
  assert.ok(page.includes("<ShareButton link={referralLink}"));
  assert.equal(api.SIGNUP_CONFIRM_MESSAGE, "Thanks! Check your inbox and confirm your email to get your personal invite link.");
});

test("client: confirm result is strictly parsed; codes and summaries exist only for a proven link", async (t) => {
  t.mock.method(globalThis, "fetch", async () => Response.json({ status: "verified", referral_code: "ABCD2345", summary }));
  assert.deepEqual(await api.confirmReferralToken(token), { status: "verified", referralCode: "ABCD2345", summary });
  globalThis.fetch = async () => Response.json({ status: "already_used", referral_code: "ABCD2345", summary });
  assert.deepEqual(await api.confirmReferralToken(token), { status: "already_used", referralCode: null, summary: null });
  globalThis.fetch = async () => Response.json({ status: "verified", referral_code: "bad code&x=1", summary: { ...summary, pending_months: -1 } });
  assert.deepEqual(await api.confirmReferralToken(token), { status: "verified", referralCode: null, summary: null });
  globalThis.fetch = async () => Response.json({ status: "surprise" });
  await assert.rejects(api.confirmReferralToken(token), /gateway_unavailable/);
  globalThis.fetch = () => { throw new Error("a malformed token must not reach the network"); };
  assert.deepEqual(await api.confirmReferralToken("bad"), { status: "invalid", referralCode: null, summary: null });
});

test("robots keeps single-use token pages out of search", async () => {
  const source = await readFile(new URL("../app/robots.ts", import.meta.url), "utf8");
  assert.match(source, /"\/verify", "\/confirm"/);
});

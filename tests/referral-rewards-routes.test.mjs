import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import ts from "typescript";

process.env.NEXT_PUBLIC_SUPABASE_URL = "https://fixture.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "test-publishable-placeholder";
const api = await import("../lib/supabase.ts");

async function loadRoute(relativePath) {
  const source = await readFile(new URL(relativePath, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  const resolved = compiled.replace(/from "@\/lib\/([^"\n]+)"/g, (_, file) => `from "${new URL(`../lib/${file}.ts`, import.meta.url).href}"`);
  return import(`data:text/javascript;base64,${Buffer.from(resolved).toString("base64")}`);
}
const confirm = await loadRoute("../app/confirm/route.ts");
const token = "a".repeat(64);
const site = "https://prompt-launchpad-waitlist.vercel.app";
const summary = { referrals_counted: 2, pending_months: 2, friend_pending_months: 1, cap_months: 12, months_per_referral: 1, friend_months: 1 };
function formRequest(body = `token=${token}`, extraHeaders = {}) {
  return new Request(`${site}/confirm`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", origin: site, ...extraHeaders }, body });
}
const enable = () => { process.env.NEXT_PUBLIC_REFERRAL_REWARDS = "enabled"; };
const disable = () => { delete process.env.NEXT_PUBLIC_REFERRAL_REWARDS; };

test("with the flag off, /confirm is inert: 404, no form, no network", async (t) => {
  disable();
  const network = t.mock.method(globalThis, "fetch", () => { throw new Error("must not reach the gateway"); });
  for (const response of [confirm.GET(new Request(`${site}/confirm?token=${token}`)), await confirm.POST(formRequest())]) {
    assert.equal(response.status, 404);
    assert.doesNotMatch(await response.text(), /<form|invite link|pending/i);
  }
  assert.equal(network.mock.calls.length, 0);
});

test("GET /confirm is scanner-safe: private headers, a POST form, never any network call", async (t) => {
  enable(); t.after(disable);
  const network = t.mock.method(globalThis, "fetch", () => { throw new Error("GET must never consume a token"); });
  const response = confirm.GET(new Request(`${site}/confirm?token=${token}`));
  assert.equal(response.status, 200);
  assert.match(response.headers.get("cache-control"), /no-store/);
  assert.equal(response.headers.get("referrer-policy"), "strict-origin");
  assert.match(response.headers.get("content-security-policy"), /default-src 'none'/);
  assert.match(await response.text(), /<form method="post" action="\/confirm"/);
  for (const bad of ["%22%3E%3Cscript%3E", "short", ""]) assert.equal(confirm.GET(new Request(`${site}/confirm?token=${bad}`)).status, 400);
  assert.equal(network.mock.calls.length, 0);
});

test("POST /confirm reveals the personal link, pending credit and standing terms only after a proven link", async (t) => {
  enable(); t.after(disable);
  const network = t.mock.method(globalThis, "fetch", async (_, options) => {
    assert.deepEqual(JSON.parse(options.body), { action: "confirm", token });
    return Response.json({ status: "verified", referral_code: "ABCD2345", summary });
  });
  const response = await confirm.POST(formRequest());
  const html = await response.text();
  assert.equal(response.status, 200);
  assert.match(html, /https:\/\/prompt-launchpad-waitlist\.vercel\.app\/\?ref=ABCD2345/);
  assert.match(html, /2 months free, pending/);
  assert.match(html, /Up to 12 months free in total/);
  assert.match(html, /one-time 2 months bonus makes it 12 months free in total/);
  for (const term of ["Not cash", "Non-transferable", "Revocable for fraud or if a referral is later removed", "Honored at launch"]) assert.ok(html.includes(term), term);
  assert.match(html, /1 month free when you subscribe/, "the friend's mirrored free month is shown");
  assert.doesNotMatch(html, /queue|boost|early[- ]access|earlier access|first paid months/i);
  assert.equal(network.mock.calls.length, 1);
});

test("a replayed, expired or invalid token never shows a code, even if the gateway misbehaves", async (t) => {
  enable(); t.after(disable);
  for (const [status, expected] of [["already_used", 200], ["expired", 400], ["invalid", 400]]) {
    t.mock.method(globalThis, "fetch", async () => Response.json({ status, referral_code: "LEAKED99", summary }), { times: 1 });
    const response = await confirm.POST(formRequest());
    assert.equal(response.status, expected);
    const html = await response.text();
    assert.doesNotMatch(html, /LEAKED99|\?ref=|pending|months/i);
    t.mock.restoreAll();
  }
});

test("malformed, duplicated, oversized and cross-origin forms never reach the gateway", async (t) => {
  enable(); t.after(disable);
  const network = t.mock.method(globalThis, "fetch", () => { throw new Error("unexpected network"); });
  for (const request of [
    formRequest("token=invalid"), formRequest(`token=${token}&token=${token}`), formRequest(`token=${token}&padding=${"x".repeat(4096)}`),
    formRequest(`token=${token}`, { origin: "https://attacker.example" }), formRequest(`token=${token}`, { origin: "null" }),
  ]) assert.equal((await confirm.POST(request)).status, 400);
  assert.equal(network.mock.calls.length, 0);
});

test("gateway failure gives a safe retry page without leaking details", async (t) => {
  enable(); t.after(disable);
  t.mock.method(globalThis, "fetch", async () => Response.json({ error: "database-password-SECRET" }, { status: 500 }));
  const response = await confirm.POST(formRequest());
  assert.equal(response.status, 503);
  const html = await response.text();
  assert.ok(!html.includes("SECRET")); assert.match(html, /method="post"/);
});

test("client: invite request normalises, sends the invite action, and only trusts an acknowledgement", async (t) => {
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, "https://fixture.supabase.co/functions/v1/waitlist");
    assert.deepEqual(JSON.parse(options.body), { action: "invite", email: "friend+1@example.com", website: "bot" });
    return Response.json({ status: "accepted", referral_code: "must-not-leak" }, { status: 202 });
  });
  assert.deepEqual(await api.requestInviteLink("  Friend+1@EXAMPLE.com ", "bot"), { status: "accepted" });
  await assert.rejects(api.requestInviteLink("not-an-email"), /invalid_email/);
  globalThis.fetch = async () => Response.json({ status: "verified" });
  await assert.rejects(api.requestInviteLink("a@example.com"), /gateway_unavailable/);
  globalThis.fetch = async () => Response.json({ error: "rate_limited", retry_after: 61 }, { status: 429 });
  await assert.rejects(api.requestInviteLink("a@example.com"), (error) => api.messageForError(error).includes("2 minutes"));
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

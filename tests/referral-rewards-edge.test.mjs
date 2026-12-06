import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHandler, emailContent, EMAIL_TERMS } from '../supabase/functions/waitlist/handler.ts';

const origin = 'https://prompt-launchpad-waitlist.vercel.app';
const token = 'a'.repeat(64);
const job = (overrides = {}) => ({ id: '11111111-2222-3333-4444-555555555555', to: 'friend@example.com', kind: 'referral_confirmation',
  token: 'b'.repeat(64), referral_code: null, unsubscribe_token: 'c'.repeat(64), referred: true, ...overrides });
const configured = { api_key: 're_test', from_email: 'Test <test@example.com>', site_url: origin };

function harness({ results = {}, config = configured, sendFails = false, withSender = true, defer = false } = {}) {
  const calls = []; const logs = []; const deferred = [];
  const handler = createHandler({
    validateKey: async (key) => key === 'public-test',
    hashIp: async (ip) => { calls.push(['hashIp', ip]); return 'hash-only'; },
    rpc: async (name, args) => {
      calls.push([name, args]);
      if (name === 'waitlist_delivery_config') { if (!config) throw new Error('delivery_not_configured'); return config; }
      if (name === 'record_waitlist_delivery') return null;
      if (!(name in results)) throw new Error(`unexpected rpc ${name}`);
      const value = results[name];
      if (value instanceof Error) throw value;
      return value;
    },
    ...(withSender ? { sendEmail: async (cfg, j) => { calls.push(['sendEmail', j.id, cfg.site_url]); if (sendFails) throw new Error('provider down'); return 'resend-id-1'; } } : {}),
    ...(defer ? { defer: (task) => deferred.push(task) } : {}),
    log: (message) => logs.push(message),
  });
  return { calls, logs, deferred, request: (body, headers = {}) => handler(new Request(origin, { method: 'POST',
    headers: { 'content-type': 'application/json', apikey: 'public-test', origin, 'cf-connecting-ip': '203.0.113.1', ...headers }, body: JSON.stringify(body) })) };
}
const names = (calls) => calls.map((c) => c[0]);

test('invite request normalises input, hashes the IP and acknowledges identically with or without a job', async () => {
  const withJob = harness({ results: { request_invite_verification: { status: 'accepted', job: job() } } });
  const without = harness({ results: { request_invite_verification: { status: 'accepted' } } });
  const a = await withJob.request({ action: 'invite', email: ' Friend@EXAMPLE.com ' });
  const b = await without.request({ action: 'invite', email: 'friend@example.com' });
  assert.equal(a.status, 202); assert.equal(b.status, 202);
  assert.deepEqual(await a.json(), { status: 'accepted' }); assert.deepEqual(await b.json(), { status: 'accepted' });
  assert.deepEqual(withJob.calls[0], ['hashIp', '203.0.113.1']);
  assert.deepEqual(withJob.calls[1], ['request_invite_verification', { p_email: 'friend@example.com', p_ip_hash: 'hash-only' }]);
});

test('a job is sent through Resend and recorded; nothing about delivery reaches the caller', async () => {
  const h = harness({ results: { request_waitlist_capture: { status: 'accepted', job: job() } } });
  const response = await h.request({ action: 'join', email: 'friend@example.com', referral: 'ABCDEFGH' });
  assert.deepEqual(await response.json(), { status: 'accepted' });
  assert.deepEqual(names(h.calls), ['hashIp', 'request_waitlist_capture', 'waitlist_delivery_config', 'sendEmail', 'record_waitlist_delivery']);
  assert.deepEqual(h.calls.at(-1), ['record_waitlist_delivery', { p_job_id: job().id, p_succeeded: true, p_provider_id: 'resend-id-1' }]);
});

test('with Resend secrets missing the send path is a logged no-op: no email, no error, same acknowledgement', async () => {
  const h = harness({ config: null, results: { request_invite_verification: { status: 'accepted', job: job() } } });
  const response = await h.request({ action: 'invite', email: 'friend@example.com' });
  assert.equal(response.status, 202); assert.deepEqual(await response.json(), { status: 'accepted' });
  assert.ok(!names(h.calls).includes('sendEmail'));
  assert.equal(h.logs.length, 1); assert.match(h.logs[0], /skipped.*not configured/i);
  assert.doesNotMatch(h.logs[0], /friend@example\.com|b{64}/, 'the notice must not log the address or token');
  assert.deepEqual(h.calls.at(-1), ['record_waitlist_delivery', { p_job_id: job().id, p_succeeded: false, p_provider_id: null }]);
  // A wrong site_url, or a missing sender dependency, is treated the same way.
  for (const options of [{ config: { ...configured, site_url: 'https://attacker.example' } }, { withSender: false }]) {
    const x = harness({ ...options, results: { request_invite_verification: { status: 'accepted', job: job() } } });
    assert.equal((await x.request({ action: 'invite', email: 'friend@example.com' })).status, 202);
    assert.ok(!names(x.calls).includes('sendEmail'));
  }
});

test('provider failure cannot change the acknowledgement and is recorded as failed', async () => {
  const failing = harness({ sendFails: true, results: { request_invite_verification: { status: 'accepted', job: job() } } });
  const r = await failing.request({ action: 'invite', email: 'friend@example.com' });
  assert.equal(r.status, 202); assert.deepEqual(await r.json(), { status: 'accepted' });
  assert.deepEqual(failing.calls.at(-1), ['record_waitlist_delivery', { p_job_id: job().id, p_succeeded: false, p_provider_id: null }]);
});

test('delivery can run after the response so latency never reveals whether mail was sent', async () => {
  const h = harness({ defer: true, results: { request_invite_verification: { status: 'accepted', job: job() } } });
  const response = await h.request({ action: 'invite', email: 'friend@example.com' });
  assert.equal(response.status, 202);
  assert.equal(h.deferred.length, 1);
  assert.ok(!names(h.calls).includes('sendEmail'), 'nothing sent before the response');
  await h.deferred[0];
  assert.ok(names(h.calls).includes('sendEmail'));
});

test('malformed or hostile jobs from the database are ignored, never sent', async () => {
  for (const bad of [{ token: 'SECRET' }, job({ to: 'not-an-email' }), job({ id: 'x' }), job({ token: 'short' }), job({ kind: 'verification' }), job({ unsubscribe_token: null })]) {
    const h = harness({ results: { request_waitlist_capture: { status: 'accepted', job: bad } } });
    const r = await h.request({ action: 'join', email: 'friend@example.com' });
    assert.equal(r.status, 202);
    assert.ok(!names(h.calls).includes('sendEmail') && !names(h.calls).includes('waitlist_delivery_config'));
  }
});

test('plain signup with no job makes no mail or config call at all', async () => {
  const h = harness({ results: { request_waitlist_capture: { status: 'accepted' } } });
  assert.deepEqual(await (await h.request({ action: 'join', email: 'plain@example.com' })).json(), { status: 'accepted' });
  assert.deepEqual(names(h.calls), ['hashIp', 'request_waitlist_capture']);
});

test('invite shares input validation, honeypot, IP and rate-limit behaviour with join', async () => {
  for (const body of [{ action: 'invite' }, { action: 'invite', email: 'a@' }, { action: 'invite', email: 'a'.repeat(65) + '@example.com' }]) {
    const h = harness(); assert.equal((await h.request(body)).status, 400); assert.deepEqual(h.calls, []);
  }
  const bot = harness(); const r = await bot.request({ action: 'invite', email: 'a@example.com', website: 'bot' });
  assert.equal(r.status, 202); assert.deepEqual(bot.calls, []);
  assert.equal((await harness().request({ action: 'invite', email: 'a@example.com' }, { 'cf-connecting-ip': '' })).status, 503);
  const limited = harness({ results: { request_invite_verification: { status: 'rate_limited', retry_after: 90 } } });
  const blocked = await limited.request({ action: 'invite', email: 'a@example.com' });
  assert.equal(blocked.status, 429); assert.equal(blocked.headers.get('retry-after'), '90');
  assert.deepEqual(await blocked.json(), { error: 'rate_limited', retry_after: 90 });
});

test('confirm returns the code and summary only for a freshly proven link', async () => {
  const summary = { referrals_counted: 1, pending_months: 1, friend_pending_months: 0, cap_months: 12, months_per_referral: 1, friend_months: 1 };
  for (const status of ['verified', 'already_verified']) {
    const h = harness({ results: { confirm_referral_token: { status, referral_code: 'ABCD2345', summary } } });
    const r = await h.request({ action: 'confirm', token });
    assert.equal(r.status, 200); assert.deepEqual(await r.json(), { status, referral_code: 'ABCD2345', summary });
    assert.deepEqual(h.calls, [['confirm_referral_token', { p_token: token }]]);
  }
  for (const status of ['already_used', 'expired', 'invalid']) {
    // Even if the database mistakenly returned extras, a replay or dead link discloses nothing.
    const h = harness({ results: { confirm_referral_token: { status, referral_code: 'LEAKED', summary } } });
    assert.deepEqual(await (await h.request({ action: 'confirm', token })).json(), { status });
  }
  assert.equal((await harness({ results: { confirm_referral_token: { status: 'surprise' } } }).request({ action: 'confirm', token })).status, 503);
});

test('confirm needs a well-formed 64-hex token and the legacy verify action stays retired', async () => {
  for (const bad of [undefined, 'short', 'g'.repeat(64), 'a'.repeat(48), 'A'.repeat(64)]) {
    const h = harness(); assert.equal((await h.request({ action: 'confirm', token: bad })).status, 400); assert.deepEqual(h.calls, []);
  }
  const legacy = harness(); const r = await legacy.request({ action: 'verify', token });
  assert.equal(r.status, 410); assert.deepEqual(legacy.calls, []);
});

test('confirmation email: link only, no referral code, plain free-month wording, terms present, no queue or boost wording', async () => {
  const friend = emailContent(configured, job({ referred: true }));
  const requester = emailContent(configured, job({ referred: false, referral_code: 'SECRET99' }));
  for (const mail of [friend, requester]) {
    assert.match(mail.text, new RegExp(`${origin}/confirm\\?token=${'b'.repeat(64)}`));
    assert.match(mail.text, new RegExp(`${origin}/unsubscribe\\?token=${'c'.repeat(64)}`));
    assert.ok(mail.text.includes(EMAIL_TERMS));
    assert.doesNotMatch(mail.text + mail.html + mail.subject, /SECRET99|queue|boost|early[- ]access|earlier access|first paid months/i);
    assert.match(mail.text, /expires in 24 hours/);
  }
  assert.match(friend.text, /1 month free for you and for your friend, honored when plans open/);
  assert.match(requester.text, /personal Prompt Launchpad invite link/);
  assert.throws(() => emailContent({ ...configured, site_url: 'https://attacker.example' }, job()), /email_unavailable/);
  assert.ok(!emailContent(configured, job({ to: '<script>' })).html.includes('<script>'));
});

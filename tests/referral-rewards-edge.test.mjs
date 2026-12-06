import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHandler, emailContent, EMAIL_TERMS, HOW_IT_WORKS, REFERRAL_COUNTS_WHEN } from '../supabase/functions/waitlist/handler.ts';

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

test('join normalises input, hashes the IP and acknowledges identically with or without a job', async () => {
  const withJob = harness({ results: { request_waitlist_capture: { status: 'accepted', job: job({ referred: false }) } } });
  const without = harness({ results: { request_waitlist_capture: { status: 'accepted' } } });
  const a = await withJob.request({ action: 'join', email: ' Friend@EXAMPLE.com ' });
  const b = await without.request({ action: 'join', email: 'friend@example.com' });
  assert.equal(a.status, 202); assert.equal(b.status, 202);
  assert.deepEqual(await a.json(), { status: 'accepted' }); assert.deepEqual(await b.json(), { status: 'accepted' });
  assert.deepEqual(withJob.calls[0], ['hashIp', '203.0.113.1']);
  assert.deepEqual(withJob.calls[1], ['request_waitlist_capture', { p_email: 'friend@example.com', p_referred_by: null, p_ip_hash: 'hash-only' }]);
});

test('the invite action is gone: every signup confirms through join', async () => {
  const h = harness();
  const r = await h.request({ action: 'invite', email: 'friend@example.com' });
  assert.equal(r.status, 400); assert.deepEqual(h.calls, []);
});

test('a job is sent through Resend and recorded; nothing about delivery reaches the caller', async () => {
  const h = harness({ results: { request_waitlist_capture: { status: 'accepted', job: job() } } });
  const response = await h.request({ action: 'join', email: 'friend@example.com', referral: 'ABCDEFGH' });
  assert.deepEqual(await response.json(), { status: 'accepted' });
  assert.deepEqual(names(h.calls), ['hashIp', 'request_waitlist_capture', 'waitlist_delivery_config', 'sendEmail', 'record_waitlist_delivery']);
  assert.deepEqual(h.calls.at(-1), ['record_waitlist_delivery', { p_job_id: job().id, p_succeeded: true, p_provider_id: 'resend-id-1' }]);
});

test('with Resend secrets missing the send path is a logged no-op: no email, no error, same acknowledgement', async () => {
  const h = harness({ config: null, results: { request_waitlist_capture: { status: 'accepted', job: job() } } });
  const response = await h.request({ action: 'join', email: 'friend@example.com' });
  assert.equal(response.status, 202); assert.deepEqual(await response.json(), { status: 'accepted' });
  assert.ok(!names(h.calls).includes('sendEmail'));
  assert.equal(h.logs.length, 1); assert.match(h.logs[0], /skipped.*not configured/i);
  assert.doesNotMatch(h.logs[0], /friend@example\.com|b{64}/, 'the notice must not log the address or token');
  assert.deepEqual(h.calls.at(-1), ['record_waitlist_delivery', { p_job_id: job().id, p_succeeded: false, p_provider_id: null }]);
  // A wrong site_url, or a missing sender dependency, is treated the same way.
  for (const options of [{ config: { ...configured, site_url: 'https://attacker.example' } }, { withSender: false }]) {
    const x = harness({ ...options, results: { request_waitlist_capture: { status: 'accepted', job: job() } } });
    assert.equal((await x.request({ action: 'join', email: 'friend@example.com' })).status, 202);
    assert.ok(!names(x.calls).includes('sendEmail'));
  }
});

test('provider failure cannot change the acknowledgement and is recorded as failed', async () => {
  const failing = harness({ sendFails: true, results: { request_waitlist_capture: { status: 'accepted', job: job() } } });
  const r = await failing.request({ action: 'join', email: 'friend@example.com' });
  assert.equal(r.status, 202); assert.deepEqual(await r.json(), { status: 'accepted' });
  assert.deepEqual(failing.calls.at(-1), ['record_waitlist_delivery', { p_job_id: job().id, p_succeeded: false, p_provider_id: null }]);
});

test('delivery can run after the response so latency never reveals whether mail was sent', async () => {
  const h = harness({ defer: true, results: { request_waitlist_capture: { status: 'accepted', job: job() } } });
  const response = await h.request({ action: 'join', email: 'friend@example.com' });
  assert.equal(response.status, 202);
  assert.equal(h.deferred.length, 1);
  assert.ok(!names(h.calls).includes('sendEmail'), 'nothing sent before the response');
  await h.deferred[0];
  assert.ok(names(h.calls).includes('sendEmail'));
});

test('malformed or hostile jobs from the database are ignored, never sent', async () => {
  for (const bad of [{ token: 'SECRET' }, job({ to: 'not-an-email' }), job({ id: 'x' }), job({ token: 'short' }), job({ kind: 'verification' }), job({ unsubscribe_token: null }),
    job({ kind: 'welcome', token: null, referral_code: 'bad code!' }), job({ kind: 'welcome', token: 'b'.repeat(64), referral_code: 'ABCD2345' })]) {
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

test('confirm returns the code and summary only for a freshly proven link', async () => {
  const summary = { referrals_counted: 1, pending_months: 1, friend_pending_months: 0, cap_months: 12, months_per_referral: 1, friend_months: 1 };
  for (const status of ['verified', 'already_verified']) {
    const h = harness({ results: { confirm_referral_token: { status, referral_code: 'ABCD2345', summary } } });
    const r = await h.request({ action: 'confirm', token });
    assert.equal(r.status, 200); assert.deepEqual(await r.json(), { status, referral_code: 'ABCD2345', summary });
    assert.deepEqual(h.calls, [['confirm_referral_token', { p_token: token }]]);
  }
  // The first confirmation hands back the welcome job, which is sent after the response.
  const welcome = job({ kind: 'welcome', token: null, referral_code: 'ABCD2345' });
  const w = harness({ defer: true, results: { confirm_referral_token: { status: 'verified', referral_code: 'ABCD2345', summary, job: welcome } } });
  const wr = await w.request({ action: 'confirm', token });
  assert.deepEqual(await wr.json(), { status: 'verified', referral_code: 'ABCD2345', summary }, 'the job never reaches the caller');
  assert.equal(w.deferred.length, 1); await w.deferred[0];
  assert.deepEqual(names(w.calls), ['confirm_referral_token', 'waitlist_delivery_config', 'sendEmail', 'record_waitlist_delivery']);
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

test('confirmation email: homepage link with the token in the fragment, no referral code, no reward claims', async () => {
  const friend = emailContent(configured, job({ referred: true }));
  const plain = emailContent(configured, job({ referred: false, referral_code: 'SECRET99' }));
  for (const mail of [friend, plain]) {
    assert.equal(mail.subject, 'Confirm your email for Prompt Launchpad');
    assert.ok(mail.text.includes(`${origin}/#confirm=${'b'.repeat(64)}`));
    assert.doesNotMatch(mail.text + mail.html, /\/confirm\?/, 'no /confirm page');
    assert.ok(mail.text.includes(`${origin}/unsubscribe?token=${'c'.repeat(64)}`));
    assert.doesNotMatch(mail.text + mail.html + mail.subject, /SECRET99|queue|boost|early[- ]access|earlier access/i);
    assert.match(mail.text, /expires in 24 hours/);
    assert.match(mail.text, /personal invite link/);
  }
  assert.match(friend.text, /makes their referral count/);
  assert.throws(() => emailContent({ ...configured, site_url: 'https://attacker.example' }, job()), /email_unavailable/);
  assert.throws(() => emailContent(configured, job({ token: null })), /email_unavailable/);
  assert.ok(!emailContent(configured, job({ to: '<script>' })).html.includes('<script>'));
});

test('welcome email: signup confirmed, personal link, the referral card steps, when a referral counts, and the terms', async () => {
  const mail = emailContent(configured, job({ kind: 'welcome', token: null, referral_code: 'ABCD2345' }));
  assert.equal(mail.subject, "You're on the Prompt Launchpad waitlist");
  assert.match(mail.text, /email is confirmed/);
  assert.ok(mail.text.includes(`${origin}/?ref=ABCD2345`));
  for (const step of HOW_IT_WORKS) assert.ok(mail.text.includes(step), step);
  assert.ok(mail.text.includes(REFERRAL_COUNTS_WHEN));
  assert.ok(mail.text.includes(EMAIL_TERMS));
  assert.ok(mail.text.includes(`${origin}/unsubscribe?token=${'c'.repeat(64)}`));
  assert.ok(mail.html.includes('href="https://prompt-launchpad-waitlist.vercel.app/?ref=ABCD2345"'));
  assert.doesNotMatch(mail.text, /#confirm=|queue|boost|early[- ]access/i);
  assert.throws(() => emailContent(configured, job({ kind: 'welcome', token: null, referral_code: null })), /email_unavailable/);
});

test('emails are branded: logo, sign-off, link to the referral card, personal link easy to copy, no personal details', async () => {
  const welcome = emailContent(configured, job({ kind: 'welcome', token: null, referral_code: 'ABCD2345' }));
  const confirm = emailContent(configured, job({ referred: false }));
  for (const mail of [welcome, confirm]) {
    assert.ok(mail.html.includes(`src="${origin}/assets/prompt-launchpad-logo.png"`));
    assert.match(mail.text, /\nPrompt Launchpad\nOpt out:/);
    assert.doesNotMatch(mail.text + mail.html, /eliot|reybenguigui|gmail|@/i);
  }
  assert.ok(welcome.text.includes(`${origin}/#refer`));
  assert.ok(welcome.html.includes(`href="${origin}/#refer"`));
  // The personal link sits alone on its own line, and in a select-all box in HTML.
  assert.ok(welcome.text.split('\n').includes(`${origin}/?ref=ABCD2345`));
  assert.match(welcome.html, /user-select:all[^>]*><a href="[^"]*\?ref=ABCD2345"/);
});

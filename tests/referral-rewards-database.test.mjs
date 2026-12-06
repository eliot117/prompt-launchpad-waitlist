import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { REFERRAL_PROGRAM } from '../lib/referral-rewards.ts';

const migrations = await Promise.all([
  '20261010212538_waitlist_hardening.sql',
  '20261010212844_waitlist_verified_count_privacy.sql',
  '20261011053740_waitlist_direct_capture.sql',
  '20261206120000_referral_rewards_verified_credits.sql',
  '20261207090000_waitlist_delivery_gmail_smtp.sql',
].map((name) => readFile(new URL(`../supabase/migrations/${name}`, import.meta.url), 'utf8')));
const reference = await readFile(new URL('./live-schema-reference.sql', import.meta.url), 'utf8');
const fixture = `
create role anon; create role authenticated; create role service_role bypassrls;
create schema vault;
create table vault.decrypted_secrets(name text, decrypted_secret text);
create table public.waitlist(
 id uuid primary key default gen_random_uuid(), email text not null unique,
 referral_code text not null unique, referred_by text, referral_count integer not null default 0,
 created_at timestamptz not null default now(), email_verified boolean not null default false,
 verified_at timestamptz, verification_token text unique, verification_expires_at timestamptz,
 constraint waitlist_email_format check(email ~* '^[^@[:space:]]+@[^@[:space:]]+\\.[^@[:space:]]+$'),
 constraint waitlist_referral_code_format check(referral_code ~ '^[A-Z0-9]{8}$'),
 constraint waitlist_referred_by_format check(referred_by is null or referred_by ~ '^[A-Z0-9]{8}$'),
 constraint waitlist_no_self_referral check(referred_by is null or referred_by<>referral_code),
 constraint waitlist_referral_count_non_negative check(referral_count>=0)
);
create table public.signup_attempts(id uuid primary key default gen_random_uuid(),ip inet not null,created_at timestamptz not null default now());
alter table public.waitlist enable row level security;
alter table public.signup_attempts enable row level security;
grant all on public.waitlist,public.signup_attempts to anon,authenticated;
create policy "Allow public inserts" on public.waitlist for insert to public with check(true);
create policy "Allow public inserts" on public.signup_attempts for insert to public with check(true);
`;
async function database({ seed = '', configured = true, enabled = true } = {}) {
  const db = new PGlite();
  await db.exec(fixture);
  await db.exec(reference);
  await db.exec(seed);
  await db.exec(`begin; ${migrations.join('\n')} commit;`);
  if (configured) await configure(db);
  if (enabled) await db.exec("update public.waitlist_program_settings set int_value=1 where key='referral_rewards_enabled'");
  return db;
}
const configure = (db) => db.exec(`insert into vault.decrypted_secrets values
  ('RESEND_API_KEY','re_test'),('RESEND_FROM_EMAIL','Test <test@example.invalid>'),('SITE_URL','https://prompt-launchpad-waitlist.vercel.app');`);
async function rpc(db, name, args = []) {
  return (await db.query(`select public.${name}(${args.map((_, i) => `$${i + 1}`).join(',')}) as result`, args)).rows[0].result;
}
let ipCounter = 0;
const freshIp = () => (++ipCounter).toString(16).padStart(64, '0');
const capture = (db, email, referral = null, ip = freshIp()) => rpc(db, 'request_waitlist_capture', [email, referral, ip]);
// Every signup gets a confirmation email now; there is no separate invite request.
const invite = (db, email, ip = freshIp()) => capture(db, email, null, ip);
const confirm = (db, token) => rpc(db, 'confirm_referral_token', [token]);
const row = async (db, email) => (await db.query('select * from public.waitlist where email=$1', [email.toLowerCase()])).rows[0];
const count = async (db, table, where = 'true') => (await db.query(`select count(*)::int as n from public.${table} where ${where}`)).rows[0].n;

/** A referrer who has confirmed their own inbox, as the real flow does it. */
async function verifiedReferrer(db, email = 'referrer@example.invalid') {
  const sent = await invite(db, email);
  assert.ok(sent.job, 'invite request must return a job to send when delivery is configured');
  const confirmed = await confirm(db, sent.job.token);
  assert.equal(confirmed.status, 'verified');
  return { email, code: confirmed.referral_code, id: (await row(db, email)).id };
}
/** A friend who signed up through the referrer's link and confirmed. */
async function confirmedFriend(db, referrer, email) {
  const signup = await capture(db, email, referrer.code);
  assert.ok(signup.job, `referral-path signup for ${email} must issue a confirmation job`);
  return { signup, confirmed: await confirm(db, signup.job.token) };
}

test('every signup confirms its email: a plain signup gets one confirmation job, identical response either way', async () => {
  const db = await database();
  try {
    const first = await capture(db, 'plain@example.invalid');
    assert.equal(first.status, 'accepted');
    assert.equal(first.job.kind, 'referral_confirmation');
    assert.equal(first.job.referred, false);
    assert.equal(first.job.referral_code, null, 'confirmation mail never carries a referral code');
    assert.match(first.job.token, /^[a-f0-9]{64}$/);
    assert.deepEqual(await capture(db, 'plain@example.invalid'), { status: 'accepted' }, 'inside the cooldown: no second mail');
    const plain = await row(db, 'plain@example.invalid');
    assert.equal(plain.email_verified, false);
    assert.equal(plain.consent_version, 'waitlist-direct-v2');
    assert.equal(await count(db, 'waitlist_delivery_jobs'), 1);
    assert.equal(await count(db, 'waitlist_credit_ledger'), 0);
    // With rewards off it is plain direct capture again: no job at all.
    const off = await database({ enabled: false });
    try {
      assert.deepEqual(await capture(off, 'plain@example.invalid'), { status: 'accepted' });
      assert.equal(await count(off, 'waitlist_delivery_jobs'), 0);
    } finally { await off.close(); }
  } finally { await db.close(); }
});

test('a referral to a code nobody has confirmed records attribution only: the friend confirms, nobody is credited', async () => {
  const db = await database();
  try {
    await capture(db, 'unconfirmed@example.invalid');
    const referrer = await row(db, 'unconfirmed@example.invalid');
    const signup = await capture(db, 'friend@example.invalid', referrer.referral_code);
    assert.equal(signup.job.referred, true);
    assert.equal((await row(db, 'friend@example.invalid')).referred_by, referrer.referral_code);
    assert.equal((await confirm(db, signup.job.token)).status, 'verified');
    assert.equal(await count(db, 'waitlist_referral_events'), 0);
    assert.equal(await count(db, 'waitlist_credit_ledger'), 0);
  } finally { await db.close(); }
});

test('with Resend secrets absent every send path is a safe no-op: no error, job parked, no attempt burned', async () => {
  const db = await database({ configured: false });
  try {
    assert.deepEqual(await invite(db, 'early@example.invalid'), { status: 'accepted' });
    const parked = (await db.query('select status,attempts,last_attempt_at from public.waitlist_delivery_jobs')).rows;
    assert.equal(parked.length, 1);
    assert.deepEqual([parked[0].status, parked[0].attempts, parked[0].last_attempt_at], ['pending', 0, null]);
    assert.equal(await rpc(db, 'waitlist_delivery_ready'), false);
    // Once Eliot adds the secrets the very same token is offered for sending.
    await configure(db);
    const retry = await invite(db, 'early@example.invalid');
    assert.ok(retry.job); assert.equal(await rpc(db, 'waitlist_delivery_ready'), true);
    assert.equal((await db.query('select attempts from public.waitlist_delivery_jobs')).rows[0].attempts, 1);
    assert.equal((await confirm(db, retry.job.token)).status, 'verified');
  } finally { await db.close(); }
});

test('happy path: referrer confirms, friend confirms, referral counts once with a full ledger', async () => {
  const db = await database();
  try {
    const referrer = await verifiedReferrer(db);
    assert.match(referrer.code, /^[A-Z0-9]{8}$/);
    const before = await rpc(db, 'referral_summary', [referrer.id]);
    assert.equal(before.pending_months, 0);

    const { signup, confirmed } = await confirmedFriend(db, referrer, 'friend@example.invalid');
    assert.equal(signup.status, 'accepted'); assert.equal(signup.job.kind, 'referral_confirmation');
    assert.equal(signup.job.referral_code, null, 'confirmation mail never carries a referral code');
    assert.equal(confirmed.status, 'verified');
    assert.equal(confirmed.summary.friend_pending_months, 1, 'the friend sees their mirrored credit');

    assert.equal(await count(db, 'waitlist_referral_events'), 1);
    assert.equal((await row(db, referrer.email)).referral_count, 1);
    const ledger = (await db.query(`select beneficiary_role,kind,amount,status,note,applied_at from public.waitlist_credit_ledger order by kind,beneficiary_role`)).rows;
    assert.deepEqual(ledger.map((r) => [r.beneficiary_role, r.kind, r.amount, r.status, r.note]), [
      ['referred', 'plan_credit', 1, 'pending', null],
      ['referrer', 'plan_credit', 1, 'pending', null],
    ]);
    assert.equal(ledger.find((r) => r.kind === 'plan_credit').applied_at, null, 'free months stay pending until launch');
    assert.deepEqual([...new Set(ledger.map((r) => r.kind))], ['plan_credit'], 'the free months are the only reward kind');
    const after = await rpc(db, 'referral_summary', [referrer.id]);
    assert.deepEqual(after, { referrals_counted: 1, pending_months: 1, friend_pending_months: 0,
      cap_months: 12, months_per_referral: 1, friend_months: 1 });
  } finally { await db.close(); }
});

test('a referral does not count until the REFERRED person confirms', async () => {
  const db = await database();
  try {
    const referrer = await verifiedReferrer(db);
    assert.ok((await capture(db, 'unconfirmed-friend@example.invalid', referrer.code)).job);
    assert.equal(await count(db, 'waitlist_referral_events'), 0);
    assert.equal(await count(db, 'waitlist_credit_ledger'), 0);
    assert.equal((await row(db, referrer.email)).referral_count, 0);
    assert.equal((await rpc(db, 'referral_summary', [referrer.id])).pending_months, 0);
  } finally { await db.close(); }
});

test('tokens are hashed, single-use, expiring, and a replay discloses nothing', async () => {
  const db = await database();
  try {
    const sent = await invite(db, 'tokens@example.invalid');
    const stored = await row(db, 'tokens@example.invalid');
    assert.notEqual(stored.verification_token_hash, sent.job.token); assert.equal(stored.verification_token, null);
    for (const bad of [null, '', 'short', 'g'.repeat(64), 'A'.repeat(64), 'a'.repeat(64)]) assert.deepEqual(await confirm(db, bad), { status: 'invalid' });
    const first = await confirm(db, sent.job.token);
    assert.equal(first.status, 'verified'); assert.ok(first.referral_code);
    const replay = await confirm(db, sent.job.token);
    assert.deepEqual(replay, { status: 'already_used' }, 'a replayed link must not reveal the referral code or summary');
    // Expiry is enforced even for a token that has never been used.
    const second = await invite(db, 'expiring@example.invalid');
    await db.query("update public.waitlist set verification_expires_at=now()-interval '1 second' where email='expiring@example.invalid'");
    assert.deepEqual(await confirm(db, second.job.token), { status: 'expired' });
    assert.equal((await row(db, 'expiring@example.invalid')).email_verified, false);
    // A fresh request after expiry issues a different token and the old one stays dead.
    const renewed = await invite(db, 'expiring@example.invalid');
    assert.notEqual(renewed.job.token, second.job.token);
    assert.deepEqual(await confirm(db, second.job.token), { status: 'invalid' });
    assert.equal((await confirm(db, renewed.job.token)).status, 'verified');
  } finally { await db.close(); }
});

test('confirming once queues one welcome email with the personal code; confirmed people are not mailed again', async () => {
  const db = await database();
  try {
    const signup = await capture(db, 'welcome@example.invalid');
    const confirmed = await confirm(db, signup.job.token);
    assert.equal(confirmed.status, 'verified');
    const me = await row(db, 'welcome@example.invalid');
    assert.equal(confirmed.referral_code, me.referral_code);
    assert.equal(confirmed.job.kind, 'welcome');
    assert.equal(confirmed.job.token, null, 'the welcome mail carries no token');
    assert.equal(confirmed.job.referral_code, me.referral_code);
    assert.equal(confirmed.job.unsubscribe_token, signup.job.unsubscribe_token, 'one opt-out link for both emails');
    // Replaying the link learns nothing and queues nothing.
    assert.deepEqual(await confirm(db, signup.job.token), { status: 'already_used' });
    // Once the welcome email is sent, signing up again sends nothing.
    await rpc(db, 'record_waitlist_delivery', [confirmed.job.id, true, 'resend-1']);
    await db.query("update public.waitlist_delivery_jobs set last_attempt_at=now()-interval '6 minutes'");
    assert.deepEqual(await capture(db, 'welcome@example.invalid'), { status: 'accepted' });
    assert.equal(await count(db, 'waitlist_delivery_jobs', "kind='welcome'"), 1);
    assert.equal(await count(db, 'waitlist_delivery_jobs'), 2);
  } finally { await db.close(); }
  // Without Resend in Vault the welcome job is parked, not attempted, and goes out later.
  const parked = await database({ configured: false });
  try {
    await configure(parked);
    const signup = await capture(parked, 'p@example.invalid');
    await parked.exec('truncate vault.decrypted_secrets');
    assert.equal((await confirm(parked, signup.job.token)).job, null);
    const job = (await parked.query("select status,attempts from public.waitlist_delivery_jobs where kind='welcome'")).rows[0];
    assert.deepEqual([job.status, job.attempts], ['pending', 0]);
    await configure(parked);
    const later = await capture(parked, 'p@example.invalid');
    assert.equal(later.job.kind, 'welcome', 'a parked welcome email is offered on the next signup attempt');
    assert.equal(await count(parked, 'waitlist_delivery_jobs', "kind='welcome'"), 1);
  } finally { await parked.close(); }
});

test('a failed welcome send is retried after the cooldown, at most three attempts, never duplicated', async () => {
  const db = await database();
  try {
    const signup = await capture(db, 'retry@example.invalid');
    const first = (await confirm(db, signup.job.token)).job;
    assert.equal(first.kind, 'welcome');
    await rpc(db, 'record_waitlist_delivery', [first.id, false, null]);
    assert.deepEqual(await capture(db, 'retry@example.invalid'), { status: 'accepted' }, 'inside the cooldown');
    for (let attempt = 2; attempt <= 3; attempt++) {
      await db.query("update public.waitlist_delivery_jobs set last_attempt_at=now()-interval '6 minutes'");
      const retry = await capture(db, 'retry@example.invalid');
      assert.equal(retry.job.id, first.id); assert.equal(retry.job.kind, 'welcome');
      await rpc(db, 'record_waitlist_delivery', [first.id, false, null]);
    }
    await db.query("update public.waitlist_delivery_jobs set last_attempt_at=now()-interval '6 minutes'");
    assert.deepEqual(await capture(db, 'retry@example.invalid'), { status: 'accepted' }, 'three attempts, then silence');
    assert.equal(await count(db, 'waitlist_delivery_jobs', "kind='welcome'"), 1);
  } finally { await db.close(); }
});

test('resend cooldown and three-attempt ceiling bound email volume per address', async () => {
  const db = await database();
  try {
    const first = await invite(db, 'bomb@example.invalid');
    assert.ok(first.job);
    assert.equal((await invite(db, 'bomb@example.invalid')).job, undefined, 'no second email inside the cooldown');
    await rpc(db, 'record_waitlist_delivery', [first.job.id, false, null]);
    for (let attempt = 2; attempt <= 3; attempt++) {
      await db.query("update public.waitlist_delivery_jobs set last_attempt_at=now()-interval '6 minutes'");
      const retry = await invite(db, 'bomb@example.invalid');
      assert.equal(retry.job.id, first.job.id); assert.equal(retry.job.token, first.job.token);
      await rpc(db, 'record_waitlist_delivery', [first.job.id, false, null]);
    }
    await db.query("update public.waitlist_delivery_jobs set last_attempt_at=now()-interval '6 minutes'");
    assert.equal((await invite(db, 'bomb@example.invalid')).job, undefined, 'three attempts per token, then silence');
  } finally { await db.close(); }
});

test('self-referral is blocked for plus-tags, case variants and gmail dot/googlemail aliases', async () => {
  const db = await database();
  try {
    const referrer = await verifiedReferrer(db, 'Casey@Example.Invalid');
    assert.equal(referrer.email, 'Casey@Example.Invalid');
    const lower = await row(db, 'casey@example.invalid');
    // Case variant: same row, attribution cannot be added to it.
    assert.deepEqual(await capture(db, 'CASEY@example.invalid', lower.referral_code), { status: 'accepted' });
    assert.equal((await row(db, 'casey@example.invalid')).referred_by, null);
    // Plus-address alias of the referrer's inbox: attribution is dropped (it still confirms its own inbox).
    for (const alias of ['casey+promo@example.invalid', 'Casey+A+B@EXAMPLE.invalid']) {
      assert.equal((await capture(db, alias, lower.referral_code)).status, 'accepted');
      assert.equal((await row(db, alias.toLowerCase())).referred_by, null, alias);
    }
    // Gmail ignores dots and treats googlemail.com as gmail.com.
    const gmail = await verifiedReferrer(db, 'e.l.i@gmail.com');
    for (const alias of ['eli@gmail.com', 'e.li+x@googlemail.com', 'ELI+tag@gmail.com']) {
      assert.equal((await capture(db, alias, gmail.code)).status, 'accepted');
      assert.equal((await row(db, alias.toLowerCase())).referred_by, null, alias);
    }
    assert.equal(await count(db, 'waitlist_referral_events'), 0);
    // A genuinely different person on the same domain is still a valid referral.
    assert.ok((await capture(db, 'someone.else@example.invalid', lower.referral_code)).job);
    // Backstop: even a direct insert of a self-referral event is rejected by the database.
    const friend = await row(db, 'casey+promo@example.invalid');
    await assert.rejects(db.query('insert into public.waitlist_referral_events(referred_id,referrer_id) values($1,$2)', [friend.id, lower.id]), /self_referral/);
  } finally { await db.close(); }
});

test('an alias that slipped in with an old attribution still cannot be credited at confirmation', async () => {
  const db = await database();
  try {
    const referrer = await verifiedReferrer(db, 'owner@example.invalid');
    // Simulate legacy data: an alias row already attributed to the referrer, with a live token.
    await db.exec(`alter table public.waitlist disable trigger waitlist_before_insert_trg;`);
    await db.query(`insert into public.waitlist(email,referral_code,referred_by) values('owner+shadow@example.invalid','SHADOW01',$1)`, [referrer.code]);
    await db.exec(`alter table public.waitlist enable trigger waitlist_before_insert_trg;`);
    const shadow = await row(db, 'owner+shadow@example.invalid');
    const job = await rpc(db, 'issue_referral_confirmation_job', [shadow.id]);
    assert.equal((await confirm(db, job.token)).status, 'verified');
    assert.equal(await count(db, 'waitlist_referral_events'), 0);
    assert.equal((await row(db, referrer.email)).referral_count, 0);
  } finally { await db.close(); }
});

test('one referral is counted per unique email even across different referrers and +tags', async () => {
  const db = await database();
  try {
    const one = await verifiedReferrer(db, 'one@example.invalid');
    const two = await verifiedReferrer(db, 'two@example.invalid');
    const first = await confirmedFriend(db, one, 'bob+1@example.invalid');
    assert.equal(first.confirmed.status, 'verified');
    const second = await confirmedFriend(db, two, 'Bob+2@example.invalid');
    // The second alias still confirms its own inbox, but earns nobody anything.
    assert.equal(second.confirmed.status, 'verified');
    assert.equal(second.confirmed.summary.friend_pending_months, 0);
    assert.equal(await count(db, 'waitlist_referral_events'), 1);
    assert.equal((await row(db, 'one@example.invalid')).referral_count, 1);
    assert.equal((await row(db, 'two@example.invalid')).referral_count, 0);
    assert.equal(await count(db, 'waitlist_credit_ledger', `beneficiary_id=(select id from public.waitlist where email='two@example.invalid')`), 0);
    const event = (await db.query('select referred_email_canonical from public.waitlist_referral_events')).rows[0];
    assert.equal(event.referred_email_canonical, 'bob@example.invalid');
    // And a person cannot be counted twice by confirming again.
    const again = await capture(db, 'bob+1@example.invalid', one.code);
    assert.equal(again.job, undefined, 'already confirmed: no new mail');
    assert.equal(await count(db, 'waitlist_referral_events'), 1);
  } finally { await db.close(); }
});

test('referrer must still be confirmed and subscribed when the friend confirms', async () => {
  const db = await database();
  try {
    const referrer = await verifiedReferrer(db);
    const signup = await capture(db, 'late@example.invalid', referrer.code);
    await db.query('update public.waitlist set unsubscribed_at=now() where id=$1', [referrer.id]);
    assert.equal((await confirm(db, signup.job.token)).status, 'verified');
    assert.equal(await count(db, 'waitlist_referral_events'), 0);
    assert.equal(await count(db, 'waitlist_credit_ledger'), 0);
  } finally { await db.close(); }
});

test('opted-out addresses are never mailed or reactivated by a new signup', async () => {
  const db = await database();
  try {
    const referrer = await verifiedReferrer(db);
    await capture(db, 'quit@example.invalid');
    await db.query("update public.waitlist set unsubscribed_at=now() where email='quit@example.invalid'");
    const before = await row(db, 'quit@example.invalid');
    const jobs = await count(db, 'waitlist_delivery_jobs', `waitlist_id=$$${before.id}$$`);
    await db.query("update public.waitlist_delivery_jobs set last_attempt_at=now()-interval '6 minutes'");
    assert.deepEqual(await capture(db, 'quit@example.invalid'), { status: 'accepted' });
    assert.deepEqual(await capture(db, 'quit@example.invalid', referrer.code), { status: 'accepted' });
    assert.deepEqual(await row(db, 'quit@example.invalid'), before);
    assert.equal(await count(db, 'waitlist_delivery_jobs', `waitlist_id=$$${before.id}$$`), jobs);
  } finally { await db.close(); }
});

test('flat 1 month per referral, plus a one-time 2-month bonus at the 10th, hard cap 12 (10 x 1 + 2)', async () => {
  const db = await database();
  try {
    const referrer = await verifiedReferrer(db);
    for (let i = 1; i <= 9; i++) await confirmedFriend(db, referrer, `friend${i}@example.invalid`);
    assert.equal((await rpc(db, 'referral_summary', [referrer.id])).pending_months, 9, 'flat 1 month each, no 1.2 rate');
    assert.equal(await count(db, 'waitlist_credit_ledger', "kind='plan_credit_bonus'"), 0, 'no bonus before the 10th');
    await confirmedFriend(db, referrer, 'friend10@example.invalid');
    let summary = await rpc(db, 'referral_summary', [referrer.id]);
    assert.equal(summary.pending_months, 12, '10 x 1 + 2');
    assert.equal(summary.referrals_counted, 10);
    const bonus = (await db.query("select amount,status,note from public.waitlist_credit_ledger where kind='plan_credit_bonus'")).rows;
    assert.deepEqual(bonus, [{ amount: 2, status: 'pending', note: null }], 'exactly one bonus, attached to the 10th referral');
    for (let i = 11; i <= 13; i++) await confirmedFriend(db, referrer, `friend${i}@example.invalid`);
    summary = await rpc(db, 'referral_summary', [referrer.id]);
    assert.equal(summary.pending_months, REFERRAL_PROGRAM.referrerMonthsCap, 'cap holds');
    assert.equal(summary.referrals_counted, 13, 'referrals past the cap are still recorded');
    assert.equal(await count(db, 'waitlist_credit_ledger', "kind='plan_credit_bonus'"), 1, 'the bonus is one-time');
    const over = (await db.query(`select kind,amount,note from public.waitlist_credit_ledger
      where beneficiary_id=$1 and note is not null order by kind,created_at`, [referrer.id])).rows;
    assert.deepEqual(over.map((r) => [r.kind, r.amount, r.note]), [
      ['plan_credit', 0, 'cap_reached'], ['plan_credit', 0, 'cap_reached'], ['plan_credit', 0, 'cap_reached']]);
    assert.equal((await row(db, referrer.email)).referral_count, 13);
    // Every friend still gets their own credit: the cap is on the referrer's earnings.
    assert.equal(await count(db, 'waitlist_credit_ledger', `beneficiary_role='referred' and amount=1`), 13);
  } finally { await db.close(); }
});

test('the 10-referral bonus is taken back if a referral is revoked or erased, and returns when the count recovers', async () => {
  const db = await database();
  try {
    const referrer = await verifiedReferrer(db);
    for (let i = 1; i <= 10; i++) await confirmedFriend(db, referrer, `b${i}@example.invalid`);
    assert.equal((await rpc(db, 'referral_summary', [referrer.id])).pending_months, 12);
    const eventOf = async (email) => (await db.query("select e.id from public.waitlist_referral_events e join public.waitlist w on w.id=e.referred_id where w.email=$1", [email])).rows[0].id;
    await rpc(db, 'revoke_referral_credit', [await eventOf('b5@example.invalid'), 'test fraud']);
    assert.equal((await rpc(db, 'referral_summary', [referrer.id])).pending_months, 9, '9 live referrals: no bonus');
    assert.equal(await count(db, 'waitlist_credit_ledger', "kind='plan_credit_bonus' and status='revoked' and revoked_reason='below_bonus_threshold'"), 1);
    await confirmedFriend(db, referrer, 'b11@example.invalid');
    assert.equal((await rpc(db, 'referral_summary', [referrer.id])).pending_months, 12, 'back to 10 live referrals: bonus granted again, within the cap');
    // Erasing a referred friend also drops the count below the threshold.
    await rpc(db, 'erase_waitlist_subject', ['b2@example.invalid']);
    assert.equal((await rpc(db, 'referral_summary', [referrer.id])).pending_months, 9);
  } finally { await db.close(); }
});

test('amounts and cap come from one settings table, so changing it changes behaviour without code edits', async () => {
  const db = await database();
  try {
    await db.exec(`update public.waitlist_program_settings set int_value=2 where key='referrer_months_per_referral';
      update public.waitlist_program_settings set int_value=3 where key='referrer_months_cap';
      update public.waitlist_program_settings set int_value=5 where key='friend_months';`);
    const referrer = await verifiedReferrer(db);
    const first = await confirmedFriend(db, referrer, 'a1@example.invalid');
    assert.equal(first.confirmed.summary.friend_pending_months, 5);
    await confirmedFriend(db, referrer, 'a2@example.invalid');
    const summary = await rpc(db, 'referral_summary', [referrer.id]);
    assert.equal(summary.pending_months, 3, '2 then min(2, 3-2)=1');
    assert.deepEqual([summary.months_per_referral, summary.cap_months], [2, 3]);
  } finally { await db.close(); }
});

test('the TypeScript constants used in static copy match the seeded database values', async () => {
  const db = await database();
  try {
    const settings = Object.fromEntries((await db.query("select key,int_value from public.waitlist_program_settings where key<>'referral_rewards_enabled'")).rows.map((r) => [r.key, r.int_value]));
    assert.deepEqual(settings, {
      referrer_months_per_referral: REFERRAL_PROGRAM.referrerMonthsPerReferral,
      referrer_months_cap: REFERRAL_PROGRAM.referrerMonthsCap,
      friend_months: REFERRAL_PROGRAM.friendMonths,
      referrer_bonus_months: REFERRAL_PROGRAM.referrerBonusMonths,
      referrer_bonus_referrals: REFERRAL_PROGRAM.referrerBonusReferrals,
    });
  } finally { await db.close(); }
});

test('fraud revocation voids every ledger row for a referral, once, and the ledger is append-only', async () => {
  const db = await database();
  try {
    const referrer = await verifiedReferrer(db);
    await confirmedFriend(db, referrer, 'fraud@example.invalid');
    const eventId = (await db.query('select id from public.waitlist_referral_events')).rows[0].id;
    await assert.rejects(rpc(db, 'revoke_referral_credit', [eventId, '  ']), /invalid_reason/);
    assert.deepEqual(await rpc(db, 'revoke_referral_credit', [eventId, 'duplicate inbox farm']), { status: 'revoked', rows: 2 });
    assert.deepEqual(await rpc(db, 'revoke_referral_credit', [eventId, 'again']), { status: 'already_revoked' });
    assert.deepEqual(await rpc(db, 'revoke_referral_credit', ['00000000-0000-0000-0000-000000000000', 'x']), { status: 'not_found' });
    assert.equal((await row(db, referrer.email)).referral_count, 0);
    const summary = await rpc(db, 'referral_summary', [referrer.id]);
    assert.deepEqual([summary.pending_months, summary.referrals_counted], [0, 0]);
    // Revocation frees the cap space but never the unique-email guard: the same inbox cannot be re-credited.
    const again = await capture(db, 'fraud@example.invalid', referrer.code);
    assert.equal(again.job, undefined);
    // Append-only ledger.
    await assert.rejects(db.query('delete from public.waitlist_credit_ledger'), /ledger_append_only/);
    await assert.rejects(db.query('update public.waitlist_credit_ledger set amount=99'), /ledger_append_only/);
    await assert.rejects(db.query("update public.waitlist_credit_ledger set status='pending',revoked_at=null,revoked_reason=null"), /ledger_revoked_is_final/);
  } finally { await db.close(); }
});

test('all entry points share one 3-per-hour allowance per IP identity', async () => {
  const db = await database();
  try {
    const ip = freshIp();
    assert.equal((await capture(db, 'q1@example.invalid', null, ip)).status, 'accepted');
    assert.equal((await invite(db, 'q2@example.invalid', ip)).status, 'accepted');
    assert.equal((await capture(db, 'q3@example.invalid', null, ip)).status, 'accepted');
    for (const blocked of [await invite(db, 'q4@example.invalid', ip), await capture(db, 'q5@example.invalid', null, ip)]) {
      assert.equal(blocked.status, 'rate_limited'); assert.ok(blocked.retry_after >= 3590 && blocked.retry_after <= 3600);
    }
    assert.equal(await count(db, 'waitlist', `email in ('q4@example.invalid','q5@example.invalid')`), 0);
    assert.equal(await count(db, 'waitlist_request_log', `ip_hash='${ip}'`), 3);
    await assert.rejects(invite(db, 'not-an-email', freshIp()), /invalid_email/);
    await assert.rejects(invite(db, 'ok@example.invalid', null), /invalid_rate_limit_identity/);
  } finally { await db.close(); }
});

test('legacy data survives, and the old verify path is retired: no replay, no credit, not callable', async () => {
  const db = await database({ configured: false, seed: `
    insert into public.waitlist(email,referral_code,email_verified,verified_at) values('legacy@example.invalid','LEGACY01',true,now());
    update public.waitlist set referral_count=7 where email='legacy@example.invalid';
  ` });
  try {
    assert.equal((await row(db, 'legacy@example.invalid')).referral_count, 7);
    assert.deepEqual(await rpc(db, 'verify_waitlist_token', ['a'.repeat(64)]), { status: 'invalid' });
    for (const signature of ['verify_waitlist_token(text)', 'request_waitlist_signup(text,text,text)']) {
      assert.equal((await db.query("select has_function_privilege('service_role',$1,'execute') as ok", [`public.${signature}`])).rows[0].ok, false, signature);
    }
    // Whatever inserts a referral event, the one award trigger writes the ledger.
    await db.exec(`insert into public.waitlist(email,referral_code,email_verified) values('p@example.invalid','PARENT01',true),('c@example.invalid','CHILD001',true);
      insert into public.waitlist_referral_events(referred_id,referrer_id)
        select c.id,p.id from public.waitlist c,public.waitlist p where c.email='c@example.invalid' and p.email='p@example.invalid';`);
    assert.equal(await count(db, 'waitlist_credit_ledger'), 2);
    assert.equal((await db.query('select referred_email_canonical from public.waitlist_referral_events')).rows[0].referred_email_canonical, 'c@example.invalid');
  } finally { await db.close(); }
});

test('server-side switch: seeded OFF, and while off nothing is mailed, confirmed or credited', async () => {
  const db = await database({ enabled: false });
  try {
    assert.equal((await db.query("select int_value from public.waitlist_program_settings where key='referral_rewards_enabled'")).rows[0].int_value, 0);
    // Plain signup: plain direct capture, no job.
    assert.deepEqual(await capture(db, 'nobody@example.invalid'), { status: 'accepted' });
    // A confirmed referrer exists from before (as under the August flow); a referral signup gets no job.
    await db.exec(`insert into public.waitlist(email,referral_code,email_verified,verified_at) values('r@example.invalid','REFER001',true,now());`);
    const res = await capture(db, 'friend@example.invalid', 'REFER001');
    assert.deepEqual(res, { status: 'accepted' });
    assert.equal(await count(db, 'waitlist_delivery_jobs'), 0);
    assert.equal((await row(db, 'friend@example.invalid')).referred_by, 'REFER001', 'attribution is still recorded');
    // A token cannot be confirmed while off, even a real one.
    await db.exec(`update public.waitlist set verification_token_hash=encode(sha256(convert_to(repeat('a',64),'UTF8')),'hex'),
      verification_expires_at=now()+interval '1 hour' where email='friend@example.invalid'`);
    assert.deepEqual(await confirm(db, 'a'.repeat(64)), { status: 'invalid' });
    assert.equal((await row(db, 'friend@example.invalid')).email_verified, false);
    // A referral event inserted by any path earns nothing while off.
    await db.exec(`insert into public.waitlist_referral_events(referred_id,referrer_id)
      select f.id,r.id from public.waitlist f,public.waitlist r where f.email='friend@example.invalid' and r.email='r@example.invalid'`);
    assert.equal(await count(db, 'waitlist_credit_ledger'), 0);
  } finally { await db.close(); }
});

test('a missing program setting fails loudly instead of granting nothing', async () => {
  const db = await database();
  try {
    await db.exec(`insert into public.waitlist(email,referral_code,email_verified) values('p@example.invalid','PARENT01',true),('c@example.invalid','CHILD001',true);
      delete from public.waitlist_program_settings where key='friend_months';`);
    await assert.rejects(db.exec(`insert into public.waitlist_referral_events(referred_id,referrer_id)
      select c.id,p.id from public.waitlist c,public.waitlist p where c.email='c@example.invalid' and p.email='p@example.invalid'`), /missing_program_setting/);
    assert.equal(await count(db, 'waitlist_referral_events'), 0);
  } finally { await db.close(); }
});

test('the plaintext token is cleared once the job is sent', async () => {
  const db = await database();
  try {
    const sent = await invite(db, 'tok@example.invalid');
    assert.ok(sent.job.token);
    await rpc(db, 'record_waitlist_delivery', [sent.job.id, true, 'prov_1']);
    assert.equal((await db.query('select token,status from public.waitlist_delivery_jobs where id=$1', [sent.job.id])).rows[0].token, null);
    assert.equal((await confirm(db, sent.job.token)).status, 'verified', 'the hashed token on the waitlist row still works');
  } finally { await db.close(); }
});

test('erasure removes the person, their jobs, events and ledger rows through one audited path', async () => {
  const db = await database();
  try {
    const referrer = await verifiedReferrer(db);
    const email = referrer.email;
    await confirmedFriend(db, referrer, 'erase-me@example.invalid');
    assert.equal(await count(db, 'waitlist_credit_ledger'), 2);
    await assert.rejects(db.query("delete from public.waitlist_credit_ledger"), /ledger_append_only/);
    const out = await rpc(db, 'erase_waitlist_subject', ['Erase-Me@example.invalid']);
    assert.equal(out.status, 'erased');
    assert.equal(await count(db, 'waitlist', "email='erase-me@example.invalid'"), 0);
    assert.equal(await count(db, 'waitlist_credit_ledger'), 0);
    assert.equal(await count(db, 'waitlist_referral_events'), 0);
    assert.equal((await row(db, email)).referral_count, 0);
    assert.equal(await count(db, 'waitlist_erasure_log'), 1);
    assert.equal((await db.query('select email_sha256 from public.waitlist_erasure_log')).rows[0].email_sha256.length, 64);
    assert.deepEqual(await rpc(db, 'erase_waitlist_subject', ['nobody@example.invalid']), { status: 'not_found' });
    assert.notEqual((await db.query("select current_setting('waitlist.erasure',true) as v")).rows[0].v, 'on', 'the erasure bypass is transaction-local and closed again');
  } finally { await db.close(); }
});

test('erasing a referrer clears the link on friends, never double-lowers counts, and the bare service role cannot touch the ledger', async () => {
  const db = await database();
  try {
    const referrer = await verifiedReferrer(db);
    await confirmedFriend(db, referrer, 'f1@example.invalid');
    const second = await confirmedFriend(db, referrer, 'f2@example.invalid');
    assert.ok(second.confirmed);
    assert.equal((await row(db, referrer.email)).referral_count, 2);
    // Fraud-revoke friend 2's referral (count drops to 1), then erase friend 2: count must stay 1.
    const ev = (await db.query("select e.id from public.waitlist_referral_events e join public.waitlist w on w.id=e.referred_id where w.email='f2@example.invalid'")).rows[0].id;
    await rpc(db, 'revoke_referral_credit', [ev, 'test fraud']);
    assert.equal((await row(db, referrer.email)).referral_count, 1);
    await rpc(db, 'erase_waitlist_subject', ['f2@example.invalid']);
    assert.equal((await row(db, referrer.email)).referral_count, 1, 'a revoked referral is not subtracted twice');
    // service_role cannot update or delete the ledger directly.
    for (const privilege of ['UPDATE', 'DELETE', 'TRUNCATE']) {
      assert.equal((await db.query('select has_table_privilege($1,$2,$3) as ok', ['service_role', 'public.waitlist_credit_ledger', privilege])).rows[0].ok, false, privilege);
    }
    // Erase the referrer: friend 1 keeps their row but loses the dangling referral code.
    assert.equal((await row(db, 'f1@example.invalid')).referred_by, referrer.code);
    assert.equal((await rpc(db, 'erase_waitlist_subject', [referrer.email])).status, 'erased');
    assert.equal((await row(db, 'f1@example.invalid')).referred_by, null);
    assert.equal(await count(db, 'waitlist_credit_ledger'), 0);
  } finally { await db.close(); }
});

test('migration aborts rather than guess when existing events collide on canonical email', async () => {
  const db = new PGlite();
  try {
    await db.exec(fixture); await db.exec(reference);
    await db.exec(`begin; ${migrations.slice(0, 3).join('\n')} commit;`);
    await db.exec(`insert into public.waitlist(email,referral_code) values('r@example.invalid','REFERRER'),('bob+1@example.invalid','BOBONE01'),('bob+2@example.invalid','BOBTWO01');
      insert into public.waitlist_referral_events(referred_id,referrer_id)
        select b.id,r.id from public.waitlist b,public.waitlist r where r.email='r@example.invalid' and b.email like 'bob+%';`);
    await assert.rejects(db.exec(`begin; ${migrations[3]} commit;`), /referral_event_canonical_conflict/);
    await db.exec('rollback;');
    assert.equal(await count(db, 'waitlist_referral_events'), 2, 'nothing was changed or deleted');
  } finally { await db.close(); }
});

test('visitor roles cannot read, write or call anything new; only the service role can', async () => {
  const db = await database();
  try {
    const functions = ['issue_waitlist_welcome_job(uuid)', 'confirm_referral_token(text)', 'revoke_referral_credit(uuid,text)',
      'referral_summary(uuid)', 'issue_referral_confirmation_job(uuid)', 'request_waitlist_capture(text,text,text)', 'waitlist_take_quota(text)',
      'waitlist_delivery_ready()', 'waitlist_setting(text)', 'canonical_email(text)', 'award_referral_rewards()',
      'waitlist_rewards_enabled()', 'waitlist_required_setting(text)', 'erase_waitlist_subject(text)', 'record_waitlist_delivery(uuid,boolean,text)'];
    for (const role of ['anon', 'authenticated']) {
      for (const signature of functions) {
        assert.equal((await db.query("select has_function_privilege($1,$2,'execute') as ok", [role, `public.${signature}`])).rows[0].ok, false, `${role}: ${signature}`);
      }
      for (const table of ['waitlist_credit_ledger', 'waitlist_program_settings', 'waitlist_referral_events', 'waitlist_erasure_log']) {
        for (const privilege of ['SELECT', 'INSERT', 'UPDATE', 'DELETE']) {
          assert.equal((await db.query('select has_table_privilege($1,$2,$3) as ok', [role, `public.${table}`, privilege])).rows[0].ok, false, `${role}: ${table} ${privilege}`);
        }
      }
      await db.exec(`set role ${role};`);
      await assert.rejects(capture(db, 'denied@example.invalid'), /permission denied/);
      await assert.rejects(db.query('select * from public.waitlist_credit_ledger'), /permission denied/);
      await db.exec('reset role;');
    }
    // The invite-request RPC is gone: every signup confirms through capture.
    assert.equal((await db.query("select to_regprocedure('public.request_invite_verification(text,text)') as f")).rows[0].f, null);
    for (const signature of functions.slice(0, 7)) {
      assert.equal((await db.query("select has_function_privilege('service_role',$1,'execute') as ok", [`public.${signature}`])).rows[0].ok, true, signature);
    }
    for (const table of ['waitlist_credit_ledger', 'waitlist_program_settings']) {
      assert.equal((await db.query('select relrowsecurity from pg_class where oid=$1::regclass', [`public.${table}`])).rows[0].relrowsecurity, true);
    }
    assert.equal((await db.query("select count(*)::int as n from pg_policies where schemaname='public'")).rows[0].n, 0);
  } finally { await db.close(); }
});

test('delivery config: Gmail SMTP secrets win when present, Resend is the fallback, SITE_URL always required', async () => {
  const db = await database({ configured: false });
  await assert.rejects(rpc(db, 'waitlist_delivery_config'), /delivery_not_configured/);
  await db.exec("insert into vault.decrypted_secrets values ('SITE_URL','https://prompt-launchpad-waitlist.vercel.app/'),('SMTP_USER','sender@example.invalid')");
  await assert.rejects(rpc(db, 'waitlist_delivery_config'), /delivery_not_configured/, 'user without password is not configured');
  await db.exec("insert into vault.decrypted_secrets values ('SMTP_APP_PASSWORD','abcd efgh ijkl mnop')");
  const smtp = await rpc(db, 'waitlist_delivery_config');
  assert.equal(smtp.provider, 'smtp'); assert.equal(smtp.smtp_user, 'sender@example.invalid');
  assert.equal(smtp.site_url, 'https://prompt-launchpad-waitlist.vercel.app'); assert.equal(smtp.smtp_from_name, null);
  await db.exec("insert into vault.decrypted_secrets values ('RESEND_API_KEY','re_x'),('RESEND_FROM_EMAIL','T <t@example.invalid>')");
  assert.equal((await rpc(db, 'waitlist_delivery_config')).provider, 'smtp', 'SMTP takes precedence');
  for (const role of ['anon', 'authenticated', 'public']) {
    assert.equal((await db.query(`select has_function_privilege('${role}','public.waitlist_delivery_config()','execute') as ok`)).rows[0].ok, false, `${role} cannot read the delivery config`);
  }
  await db.exec("delete from vault.decrypted_secrets where name like 'SMTP_%'");
  const resend = await rpc(db, 'waitlist_delivery_config');
  assert.equal(resend.provider, 'resend'); assert.equal(resend.api_key, 're_x');
});

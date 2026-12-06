-- Referral rewards, restored on the referral path only.
--
-- Plain signup is unchanged: one step, no verification, no email. Verification
-- exists only for (a) a referred friend who arrived through an eligible invite
-- link and (b) someone who asks for their own personal invite link. A referral
-- counts only once the REFERRED person confirms their own inbox.
--
-- Decisions this encodes (Eliot, 2026-12-06):
--   * Credit is a pending ledger entry ("credit toward your first paid months when
--     plans open"). Nothing here bills or applies anything; no billing system exists.
--   * Every credit is an auditable ledger row. This deliberately supersedes the
--     August "no audit table" rule.
--   * Referrer gets credit (1 month/referral, capped at 12) plus an immediate
--     non-monetary early-access boost. The referred friend gets a mirrored credit.
--   * All amounts and caps live in waitlist_program_settings, nowhere else in SQL.
--
-- Apply only to a Supabase branch until Eliot approves the live project. Existing
-- rows, referral_count values and opt-outs are preserved; nothing is recomputed.

-- Explicit transaction: new functions never exist without their revokes, even when the
-- runner would otherwise apply statements one by one. A failure leaves nothing behind.
begin;

do $$
begin
  if to_regclass('public.waitlist') is null
    or to_regclass('public.waitlist_referral_events') is null
    or to_regclass('public.waitlist_delivery_jobs') is null
    or to_regclass('public.waitlist_request_log') is null
    or to_regprocedure('public.request_waitlist_capture(text,text,text)') is null then
    raise exception 'referral_rewards_prerequisites_missing: apply the hardening and direct-capture migrations first';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 1. Program settings: the single SQL source for amounts and caps.
-- ---------------------------------------------------------------------------
create table public.waitlist_program_settings(
  key text primary key check(key ~ '^[a-z_]{1,64}$'),
  int_value integer not null check(int_value>=0),
  updated_at timestamptz not null default now()
);
insert into public.waitlist_program_settings(key,int_value) values
  ('referrer_months_per_referral',1),
  ('referrer_months_cap',12),
  ('friend_months',1),
  ('early_access_boosts_per_referral',1),
  ('early_access_boost_cap',12),
  ('referrer_bonus_months',2),
  ('referrer_bonus_referrals',10),
  ('referral_rewards_enabled',0);
comment on table public.waitlist_program_settings is
  'Referral program amounts. Change values here only; ledger rows snapshot what was granted, so edits never rewrite history. lib/referral-rewards.ts mirrors these for static copy and a test fails if they drift.';

create function public.waitlist_setting(p_key text) returns integer
language sql stable security definer set search_path='' as $$
  select int_value from public.waitlist_program_settings where key=p_key
$$;

-- Server-side master switch (default OFF). NEXT_PUBLIC_REFERRAL_REWARDS only hides
-- the website UI; this is what actually stops the database and Edge Function from
-- issuing confirmation mail, confirming referral tokens or granting credit. Turn on
-- with: update public.waitlist_program_settings set int_value=1, updated_at=now()
--        where key='referral_rewards_enabled';
create function public.waitlist_rewards_enabled() returns boolean
language sql stable security definer set search_path='' as $$
  select coalesce((select int_value from public.waitlist_program_settings where key='referral_rewards_enabled'),0)=1
$$;

-- Program amounts must exist: a missing row must fail loudly, never grant 0 silently.
create function public.waitlist_required_setting(p_key text) returns integer
language plpgsql stable security definer set search_path='' as $$
declare v integer;
begin
  select int_value into v from public.waitlist_program_settings where key=p_key;
  if v is null then raise exception 'missing_program_setting:%',p_key using errcode='23514'; end if;
  return v;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Token state and delivery kinds.
-- ---------------------------------------------------------------------------
-- Tokens are hashed at rest (existing verification_token_hash). Single use is
-- tracked here so a replayed link can be told apart from an unknown one.
alter table public.waitlist add column verification_token_used_at timestamptz;
comment on column public.waitlist.verification_token_used_at is
  'Set when the current verification token was consumed. A used token never verifies or discloses anything again.';

do $$
declare v_name text;
begin
  select c.conname into v_name from pg_constraint c
   where c.conrelid='public.waitlist_delivery_jobs'::regclass and c.contype='c'
     and pg_get_constraintdef(c.oid) like '%verification%' and pg_get_constraintdef(c.oid) like '%kind%';
  if v_name is not null then
    execute format('alter table public.waitlist_delivery_jobs drop constraint %I',v_name);
  end if;
end $$;
alter table public.waitlist_delivery_jobs add constraint waitlist_delivery_jobs_kind_check
  check(kind in ('verification','confirmation','referral_confirmation'));

-- ---------------------------------------------------------------------------
-- 3. Canonical email: one inbox, one referral.
-- ---------------------------------------------------------------------------
-- Lower-cases, strips +tags, folds googlemail.com into gmail.com and ignores dots
-- in gmail local parts. Used for self-referral blocking and one-per-email.
create function public.canonical_email(p_email text) returns text
language plpgsql immutable set search_path='' as $$
declare v text:=lower(btrim(coalesce(p_email,''))); v_local text; v_domain text; v_base text;
begin
  v_local:=split_part(v,'@',1);
  v_domain:=substr(v,length(v_local)+2);
  if v_domain='googlemail.com' then v_domain:='gmail.com'; end if;
  v_base:=split_part(v_local,'+',1);
  if v_base<>'' then v_local:=v_base; end if;
  if v_domain='gmail.com' then v_local:=replace(v_local,'.',''); end if;
  return v_local||'@'||v_domain;
end $$;

create function public.waitlist_valid_email(p_email text) returns boolean
language sql immutable set search_path='' as $$
  select p_email is not null and octet_length(p_email)<=254 and octet_length(split_part(p_email,'@',1))<=64
    and p_email ~ '^[a-z0-9.!#$%&''*+/=?^_`{|}~-]+@[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'
$$;

-- ---------------------------------------------------------------------------
-- 4. Referral events: add canonical-email uniqueness and a self-referral backstop.
-- ---------------------------------------------------------------------------
alter table public.waitlist_referral_events add column referred_email_canonical text;
update public.waitlist_referral_events e set referred_email_canonical=public.canonical_email(w.email)
  from public.waitlist w where w.id=e.referred_id;
do $$
begin
  if exists(select 1 from public.waitlist_referral_events where referred_email_canonical is not null
            group by referred_email_canonical having count(*)>1) then
    raise exception 'referral_event_canonical_conflict: reconcile existing referral events explicitly before migration';
  end if;
end $$;
create unique index waitlist_referral_events_canonical_unique
  on public.waitlist_referral_events(referred_email_canonical) where referred_email_canonical is not null;

create function public.waitlist_referral_events_guard() returns trigger
language plpgsql security definer set search_path='' as $$
declare v_referred text; v_referrer text;
begin
  select email into v_referred from public.waitlist where id=new.referred_id;
  select email into v_referrer from public.waitlist where id=new.referrer_id;
  new.referred_email_canonical:=public.canonical_email(v_referred);
  -- Backstop for any path that inserts events: a person cannot refer their own inbox,
  -- including plus-addressed, case-variant and gmail dot-variant aliases.
  if public.canonical_email(v_referrer)=new.referred_email_canonical then
    raise exception 'self_referral' using errcode='23514';
  end if;
  return new;
end $$;
create trigger waitlist_referral_events_guard_trg before insert on public.waitlist_referral_events
  for each row execute function public.waitlist_referral_events_guard();

-- ---------------------------------------------------------------------------
-- 5. The credit ledger. Append-only; only status may move forward.
-- ---------------------------------------------------------------------------
create table public.waitlist_credit_ledger(
  id uuid primary key default gen_random_uuid(),
  referral_event_id uuid not null references public.waitlist_referral_events(id),
  beneficiary_id uuid not null references public.waitlist(id),
  beneficiary_role text not null check(beneficiary_role in ('referrer','referred')),
  kind text not null check(kind in ('plan_credit','plan_credit_bonus','early_access')),
  amount integer not null check(amount>=0),
  status text not null default 'pending' check(status in ('pending','applied','revoked')),
  note text,
  created_at timestamptz not null default now(),
  applied_at timestamptz,
  revoked_at timestamptz,
  revoked_reason text,
  unique(referral_event_id,beneficiary_id,kind),
  check(kind not in ('early_access','plan_credit_bonus') or beneficiary_role='referrer'),
  check(status<>'applied' or applied_at is not null),
  check(status<>'revoked' or (revoked_at is not null and revoked_reason is not null))
);
create index waitlist_credit_ledger_beneficiary_idx on public.waitlist_credit_ledger(beneficiary_id,kind,status);
comment on table public.waitlist_credit_ledger is
  'Auditable record of every referral reward. plan_credit amount = months of credit toward the first paid months when plans open (status pending until launch; not cash, non-transferable, revocable for fraud). early_access amount = queue boosts, effective immediately (status applied). amount 0 rows record a cap being reached. Rows are never deleted or edited except status moving forward.';

create function public.waitlist_credit_ledger_guard() returns trigger
language plpgsql set search_path='' as $$
begin
  if tg_op='DELETE' then raise exception 'ledger_append_only' using errcode='23514'; end if;
  if (old.id,old.referral_event_id,old.beneficiary_id,old.beneficiary_role,old.kind,old.amount,old.note,old.created_at)
     is distinct from (new.id,new.referral_event_id,new.beneficiary_id,new.beneficiary_role,new.kind,new.amount,new.note,new.created_at) then
    raise exception 'ledger_append_only' using errcode='23514';
  end if;
  if old.status='revoked' and new.status<>'revoked' then raise exception 'ledger_revoked_is_final' using errcode='23514'; end if;
  if old.status='applied' and new.status='pending' then raise exception 'ledger_status_cannot_regress' using errcode='23514'; end if;
  return new;
end $$;
create trigger waitlist_credit_ledger_guard_trg before update or delete on public.waitlist_credit_ledger
  for each row execute function public.waitlist_credit_ledger_guard();

-- Rewards are written wherever a referral event is: one place, whichever path
-- inserted it. Serialised per referrer so the cap arithmetic cannot race.
create function public.award_referral_rewards() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  v_per integer; v_cap integer; v_friend integer; v_boost integer; v_boost_cap integer;
  v_used integer; v_grant integer; v_bonus integer; v_threshold integer; v_count integer;
begin
  -- Rewards paused (the default): the referral is still recorded, nothing is granted.
  if not public.waitlist_rewards_enabled() then return new; end if;
  v_per:=public.waitlist_required_setting('referrer_months_per_referral');
  v_cap:=public.waitlist_required_setting('referrer_months_cap');
  v_friend:=public.waitlist_required_setting('friend_months');
  v_boost:=public.waitlist_required_setting('early_access_boosts_per_referral');
  v_boost_cap:=public.waitlist_required_setting('early_access_boost_cap');
  v_bonus:=public.waitlist_required_setting('referrer_bonus_months');
  v_threshold:=public.waitlist_required_setting('referrer_bonus_referrals');
  perform pg_advisory_xact_lock(hashtextextended('waitlist:credit:'||new.referrer_id::text,0));

  select coalesce(sum(amount),0) into v_used from public.waitlist_credit_ledger
    where beneficiary_id=new.referrer_id and beneficiary_role='referrer' and kind in ('plan_credit','plan_credit_bonus') and status<>'revoked';
  v_grant:=greatest(0,least(v_per,v_cap-v_used));
  insert into public.waitlist_credit_ledger(referral_event_id,beneficiary_id,beneficiary_role,kind,amount,note)
    values(new.id,new.referrer_id,'referrer','plan_credit',v_grant,case when v_grant<v_per then 'cap_reached' end);

  -- One-time bonus when the referrer reaches the threshold number of live (non-revoked)
  -- referrals, inside the same overall cap: 10 x 1 + 2 = 12. Granted again only if an
  -- earlier bonus was revoked and the count has climbed back to the threshold.
  select count(*) into v_count from public.waitlist_credit_ledger
    where beneficiary_id=new.referrer_id and beneficiary_role='referrer' and kind='plan_credit' and status<>'revoked';
  if v_count>=v_threshold and not exists(select 1 from public.waitlist_credit_ledger
       where beneficiary_id=new.referrer_id and kind='plan_credit_bonus' and status<>'revoked') then
    select coalesce(sum(amount),0) into v_used from public.waitlist_credit_ledger
      where beneficiary_id=new.referrer_id and beneficiary_role='referrer' and kind in ('plan_credit','plan_credit_bonus') and status<>'revoked';
    v_grant:=greatest(0,least(v_bonus,v_cap-v_used));
    insert into public.waitlist_credit_ledger(referral_event_id,beneficiary_id,beneficiary_role,kind,amount,note)
      values(new.id,new.referrer_id,'referrer','plan_credit_bonus',v_grant,case when v_grant<v_bonus then 'cap_reached' end);
  end if;

  select coalesce(sum(amount),0) into v_used from public.waitlist_credit_ledger
    where beneficiary_id=new.referrer_id and kind='early_access' and status<>'revoked';
  v_grant:=greatest(0,least(v_boost,v_boost_cap-v_used));
  insert into public.waitlist_credit_ledger(referral_event_id,beneficiary_id,beneficiary_role,kind,amount,status,applied_at,note)
    values(new.id,new.referrer_id,'referrer','early_access',v_grant,'applied',now(),case when v_grant<v_boost then 'cap_reached' end);

  insert into public.waitlist_credit_ledger(referral_event_id,beneficiary_id,beneficiary_role,kind,amount)
    values(new.id,new.referred_id,'referred','plan_credit',v_friend);
  return new;
end $$;
create trigger waitlist_referral_events_award_trg after insert on public.waitlist_referral_events
  for each row execute function public.award_referral_rewards();

-- ---------------------------------------------------------------------------
-- 6. Helpers: quota (shared with direct capture), delivery readiness, jobs.
-- ---------------------------------------------------------------------------
-- Same table, same lock namespace and same 3/hour window as request_waitlist_capture
-- always used; now factored so every entry point consumes one allowance.
create function public.waitlist_take_quota(p_ip_hash text) returns integer
language plpgsql security definer set search_path='' as $$
declare v_count bigint; v_oldest timestamptz;
begin
  perform pg_advisory_xact_lock(hashtextextended('waitlist:ip:'||p_ip_hash,0));
  select count(*),min(created_at) into v_count,v_oldest
    from public.waitlist_request_log where ip_hash=p_ip_hash and created_at>now()-interval '1 hour';
  if v_count>=3 then
    return greatest(1,least(3600,ceil(extract(epoch from (v_oldest+interval '1 hour'-now())))::integer));
  end if;
  insert into public.waitlist_request_log(ip_hash) values(p_ip_hash);
  return null;
end $$;

create function public.waitlist_delivery_ready() returns boolean
language plpgsql security definer set search_path='' as $$
begin
  perform public.waitlist_delivery_config();
  return true;
exception when sqlstate '22023' then
  return false;
end $$;

-- Issues (or reuses) the single-use, 24-hour confirmation token and its job.
-- Returns the job to send, or null when nothing should be sent right now. When
-- Resend is not configured in Vault it records the job as pending, raises a
-- notice and returns null: a safe no-op, never an error, and no attempt burned.
create function public.issue_referral_confirmation_job(p_waitlist_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_row public.waitlist%rowtype; v_job public.waitlist_delivery_jobs%rowtype;
  v_token text; v_unsubscribe text;
begin
  select * into v_row from public.waitlist where id=p_waitlist_id for update;
  if not found or v_row.unsubscribed_at is not null then return null; end if;
  select * into v_job from public.waitlist_delivery_jobs where waitlist_id=v_row.id and kind='referral_confirmation'
    order by created_at desc,id desc limit 1 for update;
  -- A cleared plaintext token (after send) is not a reason to mint a new one: only
  -- absence, suppression, expiry or use is, so cooldown and the attempt ceiling hold.
  if v_job.id is null or v_job.status='suppressed'
     or v_row.verification_token_hash is null or v_row.verification_expires_at is null
     or v_row.verification_expires_at<=now() or v_row.verification_token_used_at is not null then
    v_token:=replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
    -- Keep the opt-out link from earlier emails valid when renewing.
    select unsubscribe_token into v_unsubscribe from public.waitlist_delivery_jobs
      where waitlist_id=v_row.id order by created_at desc,id desc limit 1;
    if v_unsubscribe is null then
      v_unsubscribe:=replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
      update public.waitlist set unsubscribe_token_hash=encode(sha256(convert_to(v_unsubscribe,'UTF8')),'hex') where id=v_row.id;
    end if;
    update public.waitlist set verification_token_hash=encode(sha256(convert_to(v_token,'UTF8')),'hex'),
      verification_expires_at=now()+interval '24 hours', verification_token_used_at=null where id=v_row.id;
    update public.waitlist_delivery_jobs set status='suppressed' where waitlist_id=v_row.id
      and kind='referral_confirmation' and status<>'sent';
    insert into public.waitlist_delivery_jobs(waitlist_id,kind,token,unsubscribe_token)
      values(v_row.id,'referral_confirmation',v_token,v_unsubscribe) returning * into v_job;
  end if;
  if v_job.status in ('sent','suppressed') or v_job.attempts>=3 or v_job.last_attempt_at>now()-interval '5 minutes' then
    return null;
  end if;
  if not public.waitlist_delivery_ready() then
    raise notice 'referral confirmation email skipped: RESEND_API_KEY / RESEND_FROM_EMAIL / SITE_URL are not set in Vault';
    return null;
  end if;
  update public.waitlist_delivery_jobs set status='sending',attempts=attempts+1,last_attempt_at=now()
    where id=v_job.id returning * into v_job;
  return jsonb_build_object('id',v_job.id,'to',v_row.email,'kind',v_job.kind,'token',v_job.token,
    'referral_code',null,'unsubscribe_token',v_job.unsubscribe_token,'referred',v_row.referred_by is not null);
end $$;

-- ---------------------------------------------------------------------------
-- 7. Direct capture: plain signup is untouched; a referral-path signup also
--    gets a confirmation job. The response never says which happened.
-- ---------------------------------------------------------------------------
create or replace function public.request_waitlist_capture(p_email text,p_referred_by text,p_ip_hash text)
returns jsonb
language plpgsql
security definer
set search_path=''
as $$
declare
  v_email text:=lower(btrim(p_email));
  v_row public.waitlist%rowtype;
  v_ref text;
  v_constraint text;
  v_try integer;
  v_retry_after integer;
  v_has_ref boolean:=nullif(btrim(coalesce(p_referred_by,'')),'') is not null;
  v_job jsonb;
begin
  if not public.waitlist_valid_email(v_email) then
    raise exception 'invalid_email' using errcode='22023';
  end if;
  if octet_length(coalesce(p_referred_by,''))>128 then
    raise exception 'invalid_referral' using errcode='22023';
  end if;
  if p_ip_hash is null or p_ip_hash !~ '^[a-f0-9]{64}$' then
    raise exception 'invalid_rate_limit_identity' using errcode='22023';
  end if;

  v_retry_after:=public.waitlist_take_quota(p_ip_hash);
  if v_retry_after is not null then
    return jsonb_build_object('status','rate_limited','retry_after',v_retry_after);
  end if;

  perform pg_advisory_xact_lock(hashtextextended('waitlist:email:'||v_email,0));
  select * into v_row from public.waitlist where email=v_email for update;
  if found then
    -- A repeated form submission is not permission to reactivate an opted-out
    -- address. Preserve first capture time and existing attribution on duplicates.
    if v_row.unsubscribed_at is null and v_row.joined_at is null then
      update public.waitlist set joined_at=now(),consent_recorded_at=now(),consent_version='waitlist-direct-v2'
        where id=v_row.id;
    end if;
    -- Only a request that itself carries a referral, for a row already attributed
    -- to one, re-offers confirmation. A plain resubmission behaves exactly as before.
    if public.waitlist_rewards_enabled() and v_has_ref and v_row.referred_by is not null and not v_row.email_verified and v_row.unsubscribed_at is null
       and exists(select 1 from public.waitlist r where r.referral_code=v_row.referred_by and r.email_verified
                  and r.unsubscribed_at is null and public.canonical_email(r.email)<>public.canonical_email(v_email)) then
      v_job:=public.issue_referral_confirmation_job(v_row.id);
      if v_job is not null then return jsonb_build_object('status','accepted','job',v_job); end if;
    end if;
    return jsonb_build_object('status','accepted');
  end if;

  -- Attribution as before, plus: an alias of the referrer's own inbox is not a referral.
  select r.referral_code into v_ref from public.waitlist r
    where r.referral_code=nullif(upper(btrim(p_referred_by)),'') and r.email<>v_email and r.unsubscribed_at is null
      and public.canonical_email(r.email)<>public.canonical_email(v_email);
  -- The existing BEFORE INSERT trigger assigns the share code and validates
  -- attribution. Retry the rare concurrent share-code collision without changing
  -- the email uniqueness requirement or deleting any data.
  for v_try in 1..5 loop
    begin
      insert into public.waitlist(id,email,referral_code,referral_count,referred_by,joined_at,consent_recorded_at,consent_version)
        values(gen_random_uuid(),v_email,null,0,v_ref,now(),now(),'waitlist-direct-v2') returning * into v_row;
      exit;
    exception when unique_violation then
      get stacked diagnostics v_constraint=CONSTRAINT_NAME;
      if v_constraint not in ('waitlist_referral_code_key','waitlist_hardened_referral_code_unique') or v_try=5 then raise; end if;
    end;
  end loop;

  -- Referral path: only when the referrer has confirmed their own inbox. An
  -- unconfirmed referrer's code is still recorded as attribution (unchanged) but
  -- cannot generate mail or credit.
  if public.waitlist_rewards_enabled() and v_row.referred_by is not null and exists(select 1 from public.waitlist r
      where r.referral_code=v_row.referred_by and r.email_verified and r.unsubscribed_at is null) then
    v_job:=public.issue_referral_confirmation_job(v_row.id);
    if v_job is not null then return jsonb_build_object('status','accepted','job',v_job); end if;
  end if;
  return jsonb_build_object('status','accepted');
end $$;

comment on function public.request_waitlist_capture(text,text,text) is
  'Service gateway only. Direct signup with atomic shared quota and a generic response. Plain signup: no verification, no email. Referral-path signup (eligible, confirmed referrer): also issues a single-use confirmation job. Never reactivates opt-outs.';

-- ---------------------------------------------------------------------------
-- 8. Invite-link request: the referrer confirms their own email first.
-- ---------------------------------------------------------------------------
create function public.request_invite_verification(p_email text,p_ip_hash text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  v_email text:=lower(btrim(p_email));
  v_row public.waitlist%rowtype;
  v_constraint text; v_try integer; v_retry_after integer; v_job jsonb;
begin
  if not public.waitlist_valid_email(v_email) then raise exception 'invalid_email' using errcode='22023'; end if;
  if p_ip_hash is null or p_ip_hash !~ '^[a-f0-9]{64}$' then
    raise exception 'invalid_rate_limit_identity' using errcode='22023';
  end if;
  v_retry_after:=public.waitlist_take_quota(p_ip_hash);
  if v_retry_after is not null then return jsonb_build_object('status','rate_limited','retry_after',v_retry_after); end if;
  -- Rewards paused: the same acknowledgement as always, and nothing is written or mailed.
  if not public.waitlist_rewards_enabled() then return jsonb_build_object('status','accepted'); end if;

  perform pg_advisory_xact_lock(hashtextextended('waitlist:email:'||v_email,0));
  select * into v_row from public.waitlist where email=v_email for update;
  if not found then
    -- Asking for an invite link is itself a waitlist signup (no referral attribution).
    for v_try in 1..5 loop
      begin
        insert into public.waitlist(id,email,referral_code,referral_count,referred_by,joined_at,consent_recorded_at,consent_version)
          values(gen_random_uuid(),v_email,null,0,null,now(),now(),'waitlist-referral-v1') returning * into v_row;
        exit;
      exception when unique_violation then
        get stacked diagnostics v_constraint=CONSTRAINT_NAME;
        if v_constraint not in ('waitlist_referral_code_key','waitlist_hardened_referral_code_unique') or v_try=5 then raise; end if;
      end;
    end loop;
  end if;
  -- Opted-out addresses are never mailed or reactivated; the answer is identical.
  if v_row.unsubscribed_at is not null then return jsonb_build_object('status','accepted'); end if;
  v_job:=public.issue_referral_confirmation_job(v_row.id);
  if v_job is null then return jsonb_build_object('status','accepted'); end if;
  return jsonb_build_object('status','accepted','job',v_job);
end $$;

-- ---------------------------------------------------------------------------
-- 9. Confirmation: the only place a referral is ever counted on this path.
-- ---------------------------------------------------------------------------
create function public.referral_summary(p_waitlist_id uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'referrals_counted',(select count(distinct l.referral_event_id) from public.waitlist_credit_ledger l
       where l.beneficiary_id=p_waitlist_id and l.beneficiary_role='referrer' and l.kind='plan_credit' and l.status<>'revoked'),
    'pending_months',coalesce((select sum(l.amount) from public.waitlist_credit_ledger l
       where l.beneficiary_id=p_waitlist_id and l.beneficiary_role='referrer' and l.kind in ('plan_credit','plan_credit_bonus') and l.status='pending'),0),
    'friend_pending_months',coalesce((select sum(l.amount) from public.waitlist_credit_ledger l
       where l.beneficiary_id=p_waitlist_id and l.beneficiary_role='referred' and l.kind='plan_credit' and l.status='pending'),0),
    'early_access_boosts',coalesce((select sum(l.amount) from public.waitlist_credit_ledger l
       where l.beneficiary_id=p_waitlist_id and l.kind='early_access' and l.status='applied'),0),
    'cap_months',public.waitlist_setting('referrer_months_cap'),
    'months_per_referral',public.waitlist_setting('referrer_months_per_referral'),
    'friend_months',public.waitlist_setting('friend_months'))
$$;

create function public.confirm_referral_token(p_token text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  v_row public.waitlist%rowtype; v_referrer uuid; v_event uuid; v_new boolean; v_status text;
begin
  if p_token is null or p_token !~ '^[a-f0-9]{64}$' then return jsonb_build_object('status','invalid'); end if;
  if not public.waitlist_rewards_enabled() then return jsonb_build_object('status','invalid'); end if;
  select * into v_row from public.waitlist where verification_token_hash=encode(sha256(convert_to(p_token,'UTF8')),'hex') for update;
  if not found or v_row.unsubscribed_at is not null then return jsonb_build_object('status','invalid'); end if;
  -- Single use: a replay learns nothing, not even the referral code.
  if v_row.verification_token_used_at is not null then return jsonb_build_object('status','already_used'); end if;
  if v_row.verification_expires_at is null or v_row.verification_expires_at<=now() then
    return jsonb_build_object('status','expired');
  end if;

  v_new:=not v_row.email_verified;
  v_status:=case when v_new then 'verified' else 'already_verified' end;
  update public.waitlist set verification_token_used_at=now(),email_verified=true,
    verified_at=coalesce(verified_at,now()) where id=v_row.id;

  -- Counted once, only on the referred person's first confirmation, and only if the
  -- referrer is a different, confirmed, still-subscribed inbox. The referred
  -- person's canonical email can be credited once ever (unique index).
  if v_new and v_row.referred_by is not null then
    select r.id into v_referrer from public.waitlist r
      where r.referral_code=v_row.referred_by and r.id<>v_row.id and r.unsubscribed_at is null and r.email_verified
        and public.canonical_email(r.email)<>public.canonical_email(v_row.email);
    if v_referrer is not null then
      insert into public.waitlist_referral_events(referred_id,referrer_id) values(v_row.id,v_referrer)
        on conflict do nothing returning id into v_event;
      if v_event is not null then
        update public.waitlist set referral_count=referral_count+1 where id=v_referrer;
      end if;
    end if;
  end if;

  return jsonb_build_object('status',v_status,'referral_code',v_row.referral_code,
    'summary',public.referral_summary(v_row.id));
end $$;

-- ---------------------------------------------------------------------------
-- 10. Fraud revocation (the standing terms promise this; it needs a mechanism).
-- ---------------------------------------------------------------------------
create function public.revoke_referral_credit(p_referral_event_id uuid,p_reason text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_referrer uuid; v_changed integer;
begin
  if p_reason is null or btrim(p_reason)='' or octet_length(p_reason)>200 then
    raise exception 'invalid_reason' using errcode='22023';
  end if;
  select referrer_id into v_referrer from public.waitlist_referral_events where id=p_referral_event_id for update;
  if v_referrer is null then return jsonb_build_object('status','not_found'); end if;
  perform pg_advisory_xact_lock(hashtextextended('waitlist:credit:'||v_referrer::text,0));
  update public.waitlist_credit_ledger set status='revoked',revoked_at=now(),revoked_reason=btrim(p_reason)
    where referral_event_id=p_referral_event_id and status<>'revoked';
  get diagnostics v_changed=row_count;
  if v_changed=0 then return jsonb_build_object('status','already_revoked'); end if;
  update public.waitlist set referral_count=greatest(0,referral_count-1) where id=v_referrer;
  -- The bonus is for reaching the threshold; falling below it takes the bonus back.
  if (select count(*) from public.waitlist_credit_ledger where beneficiary_id=v_referrer and beneficiary_role='referrer'
        and kind='plan_credit' and status<>'revoked')<public.waitlist_required_setting('referrer_bonus_referrals') then
    update public.waitlist_credit_ledger set status='revoked',revoked_at=now(),revoked_reason='below_bonus_threshold'
      where beneficiary_id=v_referrer and kind='plan_credit_bonus' and status<>'revoked';
  end if;
  return jsonb_build_object('status','revoked','rows',v_changed);
end $$;

-- ---------------------------------------------------------------------------
-- 10b. Retire the August-style verify path. It ignored single-use, did not require
--      a confirmed referrer or alias folding, and fed the award trigger. Replaced
--      by confirm_referral_token; the old entry points are stubbed and unreachable.
-- ---------------------------------------------------------------------------
create or replace function public.verify_waitlist_token(p_token text) returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object('status','invalid')
$$;
revoke all on function public.verify_waitlist_token(text) from public, anon, authenticated, service_role;
revoke all on function public.request_waitlist_signup(text,text,text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 10c. Raw tokens do not outlive the send: once a job is sent, or has spent its
--      last attempt, the plaintext is cleared (only the hash on waitlist remains).
-- ---------------------------------------------------------------------------
create or replace function public.record_waitlist_delivery(p_job_id uuid,p_succeeded boolean,p_provider_id text) returns void
language plpgsql security definer set search_path='' as $$
begin
  update public.waitlist_delivery_jobs set status=case when p_succeeded then 'sent' else 'failed' end,
    provider_id=case when p_succeeded then left(p_provider_id,200) else null end,
    provider_accepted_at=case when p_succeeded then now() else null end,
    token=case when p_succeeded or attempts>=3 then null else token end
    where id=p_job_id and status in ('sending','failed');
end $$;

-- ---------------------------------------------------------------------------
-- 10d. Erasure. The ledger is append-only, so a data-subject erasure request needs
--      one audited path rather than hand-disabling triggers. This removes the
--      person's own row, jobs, referral events (as referrer or referred) and the
--      ledger rows hanging off them. Consequence, by design: credit a referrer
--      earned from an erased friend is removed with that friend's record.
-- ---------------------------------------------------------------------------
create table public.waitlist_erasure_log(
  id uuid primary key default gen_random_uuid(),
  erased_at timestamptz not null default now(),
  email_sha256 text not null,
  ledger_rows integer not null,
  event_rows integer not null
);
alter table public.waitlist_erasure_log enable row level security;
revoke all on table public.waitlist_erasure_log from public, anon, authenticated;

create or replace function public.waitlist_credit_ledger_guard() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if tg_op='DELETE' then
    if coalesce(current_setting('waitlist.erasure',true),'')='on' then return old; end if;
    raise exception 'ledger_append_only' using errcode='23514';
  end if;
  if (old.id,old.referral_event_id,old.beneficiary_id,old.beneficiary_role,old.kind,old.amount,old.note,old.created_at)
     is distinct from (new.id,new.referral_event_id,new.beneficiary_id,new.beneficiary_role,new.kind,new.amount,new.note,new.created_at) then
    raise exception 'ledger_append_only' using errcode='23514';
  end if;
  if old.status='revoked' and new.status<>'revoked' then raise exception 'ledger_revoked_is_final' using errcode='23514'; end if;
  if old.status='applied' and new.status='pending' then raise exception 'ledger_status_cannot_regress' using errcode='23514'; end if;
  return new;
end $$;

create function public.erase_waitlist_subject(p_email text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  v_email text:=lower(btrim(p_email)); v_id uuid; v_code text; v_events uuid[]; v_ledger integer; v_ev integer;
begin
  select id,referral_code into v_id,v_code from public.waitlist where email=v_email for update;
  if v_id is null then return jsonb_build_object('status','not_found'); end if;
  select coalesce(array_agg(id),'{}') into v_events from public.waitlist_referral_events
    where referred_id=v_id or referrer_id=v_id;
  -- A referrer loses this referral from their count only if it still counted
  -- (fraud revocation already lowered it once).
  update public.waitlist w set referral_count=greatest(0,referral_count-1)
    where w.id in (select e.referrer_id from public.waitlist_referral_events e where e.referred_id=v_id
      and exists(select 1 from public.waitlist_credit_ledger l where l.referral_event_id=e.id
        and l.beneficiary_role='referrer' and l.kind='plan_credit' and l.status<>'revoked'));
  perform set_config('waitlist.erasure','on',true);
  delete from public.waitlist_credit_ledger where referral_event_id=any(v_events) or beneficiary_id=v_id;
  get diagnostics v_ledger=row_count;
  -- Referrers who fall below the bonus threshold because a friend was erased lose the bonus.
  update public.waitlist_credit_ledger set status='revoked',revoked_at=now(),revoked_reason='below_bonus_threshold'
    where kind='plan_credit_bonus' and status<>'revoked' and beneficiary_id in (
      select referrer_id from public.waitlist_referral_events where referred_id=v_id)
    and (select count(*) from public.waitlist_credit_ledger l2 where l2.beneficiary_id=waitlist_credit_ledger.beneficiary_id
         and l2.beneficiary_role='referrer' and l2.kind='plan_credit' and l2.status<>'revoked')
        <public.waitlist_required_setting('referrer_bonus_referrals');
  -- People this person referred keep their own rows but lose the link back, and the
  -- erased share code cannot be re-issued to attribute anyone to a new owner.
  update public.waitlist set referred_by=null where referred_by=v_code;
  delete from public.waitlist_referral_events where id=any(v_events);
  get diagnostics v_ev=row_count;
  delete from public.waitlist_delivery_jobs where waitlist_id=v_id;
  delete from public.waitlist where id=v_id;
  perform set_config('waitlist.erasure','off',true);
  insert into public.waitlist_erasure_log(email_sha256,ledger_rows,event_rows)
    values(encode(sha256(convert_to(v_email,'UTF8')),'hex'),v_ledger,v_ev);
  return jsonb_build_object('status','erased','ledger_rows',v_ledger,'event_rows',v_ev);
end $$;

-- ---------------------------------------------------------------------------
-- 11. Privacy: no visitor access to any new table or function.
-- ---------------------------------------------------------------------------
do $$
declare v text; p record; f record;
begin
  foreach v in array array['waitlist_program_settings','waitlist_credit_ledger','waitlist_erasure_log'] loop
    execute format('alter table public.%I enable row level security',v);
    execute format('revoke all on table public.%I from public, anon, authenticated',v);
    if v='waitlist_credit_ledger' then
      -- Only the definer functions may change the ledger, so the erasure bypass is not
      -- reachable with a bare service-role connection.
      execute 'revoke update, delete, truncate on table public.waitlist_credit_ledger from service_role';
    end if;
    for p in select policyname from pg_policies where schemaname='public' and tablename=v loop
      execute format('drop policy %I on public.%I',p.policyname,v);
    end loop;
  end loop;
  for f in select p2.oid::regprocedure as signature from pg_proc p2 join pg_namespace n on n.oid=p2.pronamespace
    where n.nspname='public' and p2.proname in ('waitlist_setting','canonical_email','waitlist_valid_email',
      'waitlist_referral_events_guard','waitlist_credit_ledger_guard','award_referral_rewards','waitlist_take_quota',
      'waitlist_delivery_ready','issue_referral_confirmation_job','request_waitlist_capture','request_invite_verification',
      'referral_summary','confirm_referral_token','revoke_referral_credit','waitlist_rewards_enabled',
      'waitlist_required_setting','erase_waitlist_subject','record_waitlist_delivery')
  loop
    execute format('revoke all on function %s from public, anon, authenticated',f.signature);
    execute format('grant execute on function %s to service_role',f.signature);
  end loop;
end $$;

commit;

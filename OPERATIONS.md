# Waitlist operations

## Current mode: direct signup
Eliot chose signup without verification emails on 2026-10-11. The website stays at https://prompt-launchpad-waitlist.vercel.app. There is no automated signup/verification/confirmation email and no email-provider configuration is required for capture. eliot.rbn18@gmail.com is the public contact for manual opt-out/privacy requests; no automated Gmail sender has been configured.

The form sends bounded, normalized input to the Supabase waitlist Edge Function. The function validates the project API key, restricts browser origins, uses the hosted ingress IP for an HMAC rate-limit identity, and calls service-only request_waitlist_capture. Visitors cannot read or write tables directly or call the private/legacy RPCs.

The database serializes by IP and canonical email, enforces three valid requests per IP identity per rolling hour, and records every allowed valid request including duplicates. Duplicate and opted-out addresses get the same generic acknowledgement. Rate-limited responses return the actual safe seconds until the oldest counted request expires. Repeated submission never reactivates an opted-out address.

New rows record joined_at, consent_version=waitlist-direct-v2 and optional source attribution. email_verified remains false: direct capture is not inbox ownership. No verification/unsubscribe tokens, delivery jobs or referral credits/events are created. Qualified referral rewards are paused. Legacy records/credits/opt-outs remain intact. Old /verify GET and POST pages no longer mutate anything; the Edge Function verification action is disabled.

## Managing the list
Use Table Editor, public schema, waitlist. A direct signup has joined_at populated. The active direct list is:

```sql
select id,email,joined_at,referred_by,created_at
from public.waitlist
where joined_at is not null and unsubscribed_at is null
order by joined_at desc;
```

Do not filter direct signups by email_verified=true or set that field merely to show capture success. The public waitlist_count deliberately remains verified-only so comparing its value around a direct signup cannot expose whether another person's email already exists. It therefore does not count direct members. The existing frontend adds a fixed2,700 baseline; that unsupported display remains a separate product issue.

For opt-out, the user emails eliot.rbn18@gmail.com from the signup address. Confirm the request's source before an authorised admin marks that exact row unsubscribed and suppresses any legacy pending jobs. Do not offer a public opt-out-by-email endpoint that lets strangers suppress someone else's row. A legacy private-token /unsubscribe link still requires an explicit POST and works without the provider.

## Configuration and privacy
Vercel needs NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY (publishable key). They are public configuration. Never expose service credentials in client variables. Preview/development currently point at production and should be isolated before casual testing.

The Edge Function uses built-in SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY. Custom authentication checks incoming API keys against this project's Auth settings; JWT verification is disabled to support modern publishable keys. The gateway no longer fetches Vault mail secrets or calls Resend. Existing mail secrets, legacy SQL functions and private job history are retained rather than deleted.

The consent notice describes waitlist/launch updates and manual opt-out. It is not proof of ownership; aliases, fabricated addresses and distributed clients remain residual list-quality risks. Google Analytics is disclosed; retention and analytics choice need operator decisions.

## Checks and release
Use Node24 or newer. Run npm ci, npm test, npm run typecheck, npm run build, npm audit --omit=dev, and npx deno@2.9.6 check supabase/functions/waitlist/index.ts. Tests cover both preserved legacy behavior and the new direct-capture boundary. PGlite tests use one connection; do not claim load-tested multi-client concurrency from them.

The direct-mode migration is 20261011053740_waitlist_direct_capture.sql. Apply after the earlier hardening/count migrations, deploy matching Edge Function files and frontend, then verify actual production form outcomes and joined_at while checking no email jobs, tokens or credits were created. Preserve restrictive grants in any rollback.

Legacy confirmation pages use strict-origin referrer policy, preventing token paths/queries from leaking while keeping browser form Origin usable. The no-write real-browser fixture at tests/waitlist-browser-fixture.mjs exercises the shared form parser; /verify production is now retired, and /unsubscribe remains active.

## Audit test data
Previous test signups are opted out and their jobs suppressed. Test-record approval does not authorise deletion. The adjacent audit report, exact-ID record manifest and cleanup draft track every created row; cleanup remains unexecuted unless Eliot separately approves it. The audit's three request logs consume allowance only until their rolling-hour windows expire. Do not silently delete or backdate logs to bypass the limit.

## Historical email mode
The earlier flow queued private verification/confirmation jobs and used Vault RESEND_API_KEY, RESEND_FROM_EMAIL and SITE_URL. Provider acceptance was never inbox proof. It had request-driven five-minute retries with a three-attempt ceiling and no automatic worker. That sending path is no longer called by the public gateway. Restoring email verification would require a separate product decision, provider/sender setup and inbox tests.

## Referral rewards (built, dormant, not live)
Branch `feat/referral-rewards-restoration` adds email confirmation for every signup and verified referral rewards. Nothing below is live: the migration is **not applied** to the Supabase project, the Edge Function is **not deployed**, and the website surfaces are off unless the build sets `NEXT_PUBLIC_REFERRAL_REWARDS=enabled`. The live "rewards inactive" copy and plain one-step signup are unchanged until both switches are on.

**Flow (Eliot, 2026-12-06).** Every signup gets one confirmation email (single-use, 24-hour token). Its link opens the homepage as `/#confirm=<token>`: the token is in the fragment, so it never reaches server logs or a Referer header. There is no `/confirm` page. The homepage takes the token out of the address bar, confirms in the background, saves the returned share code in `localStorage` (`pl_personal_invite`), and shows the personal link in the existing "Your invite link" row (both share buttons copy the same link). The first confirmation also queues a second, welcome email: signup confirmed, the personal invite link, the four "How it works" lines from the referral card, when a referral counts, and the standing terms. A referral counts only when the REFERRED person signs up through the link and confirms their own email. After signup the status line reads "Thanks! Check your inbox and confirm your email to get your personal invite link." Known tradeoff: a mail scanner that runs page scripts could open the link and confirm on the person's behalf; the personal link is still delivered by the welcome email.

**Free months.** Every reward is a row in `waitlist_credit_ledger` (append-only; only `status` moves forward; fraud revocation via service-only `revoke_referral_credit`). Referrer: 1 free month per verified referral, plus a one-time 2-month bonus (ledger kind `plan_credit_bonus`) when the 10th live referral lands, hard cap 12 months total (10 x 1 + 2 = 12; later referrals are recorded at 0). The bonus is taken back if a referral is revoked or erased and the live count falls below 10, and re-granted if the count recovers. Friend: 1 free month when they subscribe. These free months are the only reward; no other perk is offered. Status is `pending` until launch; nothing bills or applies today. Public standing terms: not cash, non-transferable, honored at launch (Eliot dropped the public "revocable" wording; the service-only `revoke_referral_credit` fraud safeguard stays as an internal mechanism and is not promised in copy). Amounts and caps live only in `waitlist_program_settings` (mirrored in `lib/referral-rewards.ts`; a test fails on drift).

**Safeguards.** Hashed single-use expiring tokens; self-referral blocked including case, `+tag`, gmail dots and googlemail aliases (`canonical_email`), enforced at attribution, at credit time and by a database trigger; one credited referral per canonical email (unique index); the referrer must be confirmed and subscribed; the shared 3-per-hour-per-IP allowance (`waitlist_take_quota`) covers every signup; a confirmed person is only re-offered a welcome email that has not gone out yet (same cooldown and 3-attempt ceiling, one welcome job per person); each token allows at most 3 sends with a 5-minute cooldown.

**Resend.** Sending reuses the existing outbox and `waitlist_delivery_config()`. With `RESEND_API_KEY`, `RESEND_FROM_EMAIL` or `SITE_URL` missing in Vault the job is parked as pending, a notice is raised, nothing is sent and nothing errors. Public responses are identical whether or not mail was sent.

**Server-side switch (default OFF).** `waitlist_program_settings.referral_rewards_enabled` is seeded `0`. While `0`, the database issues no confirmation mail, `confirm_referral_token` answers `invalid`, signup is plain direct capture, and the award trigger grants nothing (attribution is still recorded). `NEXT_PUBLIC_REFERRAL_REWARDS` only hides the website UI; it does not gate the server. Turn on with `update public.waitlist_program_settings set int_value=1, updated_at=now() where key='referral_rewards_enabled';`. Referrals that happen while off earn nothing retroactively.

**Retired and hardened.** `verify_waitlist_token` is stubbed to `invalid` and it and `request_waitlist_signup` are revoked from `service_role` (the old path ignored single-use and fed the award trigger). Missing program settings raise `missing_program_setting` instead of granting 0. Plaintext tokens in `waitlist_delivery_jobs.token` are cleared once a job is sent or spends its last attempt (the hash on `waitlist` remains).

**Erasure.** `erase_waitlist_subject(email)` (service role only, logged in `waitlist_erasure_log` by email hash) deletes the person's row, jobs, referral events and ledger rows through the one allowed bypass of the append-only ledger. By design a referrer loses the credit earned from an erased friend, and erasing a referrer also deletes the mirrored credit their friends held (friends keep their signup, minus the referral link). Revoked referrals are not subtracted twice from `referral_count`. `service_role` cannot update or delete the ledger directly; only the definer functions can. The migration runs in an explicit transaction. Known tradeoff: `canonical_email` strips `+tags` for every provider, which can merge distinct inboxes at non-Gmail providers.

**To go live (Eliot, in order).** 1) Review the draft copy in `lib/referral-rewards-copy.ts` and the email text in `supabase/functions/waitlist/handler.ts`. 2) Apply `20261206120000_referral_rewards_verified_credits.sql` to a Supabase branch first, then the live project. 3) Add the three Vault secrets, deploy the Edge Function, do a real-inbox test. 4) Replace the live "rewards inactive" copy, wire `PendingCreditCounter` if wanted, update the tripwire test, and set the flag. Set the SQL switch and the flag together: the flag alone shows the "check your inbox" message while the database sends nothing.

**Gmail SMTP (optional, replaces Resend when present).** If Vault holds `SMTP_USER` and `SMTP_APP_PASSWORD` (plus optional `SMTP_FROM_NAME`, default "Prompt Launchpad"), the Edge Function sends through `smtp.gmail.com:465` (implicit TLS; Edge blocks ports 25 and 587) and ignores the Resend secrets. Delete the two SMTP secrets to go back to Resend. The app password is a Google app password (needs 2-Step Verification); it is pasted into Vault by the owner only and never logged or committed. Gmail caps sending at about 500 a day. `SITE_URL` is still required.

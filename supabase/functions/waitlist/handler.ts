/** "referral_confirmation" is the confirm-your-email message every signup gets
 * (the name predates confirmation for everyone); "welcome" follows the first
 * confirmation and carries the personal invite link. */
export type DeliveryJob = {
  id: string; to: string; kind: "referral_confirmation" | "welcome";
  token: string | null; referral_code: string | null; unsubscribe_token: string; referred: boolean;
};
/** provider "smtp" (Gmail, from Vault SMTP_* secrets) wins when present; otherwise Resend as before. */
export type DeliveryConfig = {
  provider?: "smtp" | "resend";
  api_key: string | null; from_email: string | null; site_url: string | null;
  smtp_user?: string | null; smtp_password?: string | null; smtp_from_name?: string | null;
};
export function deliveryConfigured(config: DeliveryConfig | null | undefined): boolean {
  if (!config || config.site_url !== CANONICAL_ORIGIN) return false;
  return config.provider === "smtp"
    ? !!config.smtp_user && !!config.smtp_password
    : !!config.api_key && !!config.from_email;
}
export type Dependencies = {
  rpc: (name: string, args?: Record<string, unknown>) => Promise<any>;
  validateKey: (key: string) => Promise<boolean>;
  hashIp: (ip: string) => Promise<string>;
  /** Sends one confirmation or welcome email through Resend and returns the provider message id. */
  sendEmail?: (config: DeliveryConfig, job: DeliveryJob) => Promise<string>;
  /** Runs delivery after the response so its latency cannot reveal whether mail was sent. */
  defer?: (task: Promise<unknown>) => void;
  log?: (message: string) => void;
};

const TOKEN = /^(?:[a-f0-9]{48}|[a-f0-9]{64})$/;
const CONFIRM_TOKEN = /^[a-f0-9]{64}$/;
const REF_CODE = /^[a-zA-Z0-9_-]{1,128}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CANONICAL_ORIGIN = "https://prompt-launchpad-waitlist.vercel.app";
const MAX_BODY = 4096;
const CONFIRM_STATUSES = ["verified", "already_verified", "already_used", "expired", "invalid"];

export function validEmail(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const email = value.trim().toLowerCase();
  return email.length <= 254 && email.split("@")[0].length <= 64 && /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(email);
}

export function trustedClientIp(request: Request): string | null {
  // Hosted Supabase ingress is behind Cloudflare. Do not trust the first
  // X-Forwarded-For entry, which may have been supplied by the caller.
  const ip = request.headers.get("cf-connecting-ip")?.trim();
  if (!ip || ip.length > 45 || !/^[0-9a-fA-F:.]+$/.test(ip)) return null;
  return ip;
}

async function readBody(request: Request): Promise<Record<string, unknown>> {
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY) throw new Error("body_too_large");
  const reader = request.body?.getReader();
  if (!reader) throw new Error("invalid_request");
  let size = 0;
  const chunks: Uint8Array[] = [];
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY) { await reader.cancel(); throw new Error("body_too_large"); }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  try {
    const data = JSON.parse(new TextDecoder().decode(bytes));
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error();
    return data;
  } catch { throw new Error("invalid_request"); }
}

function validJob(job: any): job is DeliveryJob {
  return !!job && typeof job === "object" && typeof job.id === "string" && UUID.test(job.id)
    && typeof job.to === "string" && validEmail(job.to)
    && (job.kind === "referral_confirmation"
      ? typeof job.token === "string" && CONFIRM_TOKEN.test(job.token)
      : job.kind === "welcome" && job.token == null && typeof job.referral_code === "string" && REF_CODE.test(job.referral_code))
    && typeof job.unsubscribe_token === "string" && CONFIRM_TOKEN.test(job.unsubscribe_token);
}

export function createHandler(deps: Dependencies) {
  const log = deps.log ?? ((message: string) => console.warn(message));

  // Never throws and never reports back to the caller: provider state is not part
  // of any public response. With no Resend credentials in Vault this is a logged no-op.
  async function deliver(job: unknown): Promise<void> {
    if (!validJob(job)) return;
    try {
      const config: DeliveryConfig | null = await deps.rpc("waitlist_delivery_config").catch(() => null);
      const configured = deliveryConfigured(config);
      if (!configured || !deps.sendEmail) {
        log("waitlist email skipped: email provider not configured in Supabase Vault");
        await deps.rpc("record_waitlist_delivery", { p_job_id: job.id, p_succeeded: false, p_provider_id: null }).catch(() => {});
        return;
      }
      try {
        const providerId = await deps.sendEmail(config!, job);
        await deps.rpc("record_waitlist_delivery", { p_job_id: job.id, p_succeeded: true, p_provider_id: providerId });
      } catch (error) {
        // Only our own code-style SMTP errors are logged (stage and reply code, never a secret).
        const reason = error instanceof Error ? error.message : "";
        if (/^smtp_[a-z_]+(_\d{3})?$/.test(reason)) log(`waitlist email failed: ${reason}`);
        await deps.rpc("record_waitlist_delivery", { p_job_id: job.id, p_succeeded: false, p_provider_id: null }).catch(() => {});
      }
    } catch { /* delivery problems must never change the acknowledgement */ }
  }

  return async (request: Request): Promise<Response> => {
    const origin = request.headers.get("origin");
    const headers: Record<string, string> = {
      "Content-Type": "application/json", "Cache-Control": "no-store", "Vary": "Origin",
      "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Expose-Headers": "Retry-After",
    };
    const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers });
    if (origin && origin !== CANONICAL_ORIGIN) return reply(403, { error: "origin_not_allowed" });
    if (origin) headers["Access-Control-Allow-Origin"] = origin;
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    if (request.method !== "POST") { headers.Allow = "POST, OPTIONS"; return reply(405, { error: "method_not_allowed" }); }
    try {
      const key = request.headers.get("apikey") ?? "";
      if (!key || key.length > 2048 || !await deps.validateKey(key)) return reply(401, { error: "unauthorized" });
      if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return reply(415, { error: "invalid_request" });
      const input = await readBody(request);
      const action = input.action;
      if (!["join", "verify", "unsubscribe", "confirm"].includes(String(action))) return reply(400, { error: "invalid_request" });
      // The legacy verification action stays retired; the homepage uses "confirm".
      if (action === "verify") return reply(410, { error: "verification_not_required" });
      if (action === "join" && !validEmail(input.email)) return reply(400, { error: "invalid_email" });
      if (action === "unsubscribe" && (typeof input.token !== "string" || !TOKEN.test(input.token))) return reply(400, { error: "invalid_token" });
      if (action === "confirm" && (typeof input.token !== "string" || !CONFIRM_TOKEN.test(input.token))) return reply(400, { error: "invalid_token" });
      if (action === "join" && input.referral != null && (typeof input.referral !== "string" || input.referral.length > 64)) return reply(400, { error: "invalid_referral" });
      if (action === "join" && input.website) return reply(202, { status: "accepted" });

      let result;
      if (action === "join") {
        const ip = trustedClientIp(request);
        if (!ip) return reply(503, { error: "client_ip_unavailable" });
        const email = (input.email as string).trim().toLowerCase();
        const ipHash = await deps.hashIp(ip);
        result = await deps.rpc("request_waitlist_capture", { p_email: email, p_referred_by: input.referral || null, p_ip_hash: ipHash });
      } else if (action === "confirm") {
        result = await deps.rpc("confirm_referral_token", { p_token: input.token });
      } else {
        result = await deps.rpc("unsubscribe_waitlist_token", { p_token: input.token });
      }
      if (result.status === "rate_limited") {
        const seconds = typeof result.retry_after === "number" && Number.isFinite(result.retry_after)
          ? Math.min(3600, Math.max(1, Math.ceil(result.retry_after))) : 3600;
        headers["Retry-After"] = String(seconds);
        return reply(429, { error: "rate_limited", retry_after: seconds });
      }
      if (action === "unsubscribe") return reply(200, { status: result.status });
      if (action === "confirm") {
        if (!CONFIRM_STATUSES.includes(result.status)) throw new Error("unexpected_database_response");
        // Code and summary exist only for a link that was just proven; a replay gets neither.
        const proven = result.status === "verified" || result.status === "already_verified";
        // The first confirmation queues the welcome email (personal link + how it works).
        if (proven && result.job) {
          const task = deliver(result.job);
          if (deps.defer) deps.defer(task); else await task;
        }
        return reply(200, proven
          ? { status: result.status, referral_code: result.referral_code ?? null, summary: result.summary ?? null }
          : { status: result.status });
      }
      if (result.status !== "accepted") throw new Error("unexpected_database_response");
      // Same response for new, existing, opted-out, plain and referral-path
      // addresses. No email, token, code, delivery state or credit is exposed.
      if (result.job) {
        const task = deliver(result.job);
        if (deps.defer) deps.defer(task); else await task;
      }
      return reply(202, { status: "accepted" });
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (["invalid_email", "invalid_referral", "invalid_request", "invalid_token"].includes(message)) return reply(400, { error: message });
      if (message === "body_too_large") return reply(413, { error: "body_too_large" });
      return reply(503, { error: "temporarily_unavailable" });
    }
  };
}

function escapeHtml(text: string) {
  return text.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
}

/**
 * DRAFT email copy, not live until Eliot approves it, deploys this function and
 * adds the Resend secrets. Plain "free" wording matching the live referral card;
 * standing terms always present.
 * tests/referral-rewards-copy.test.mjs keeps the terms in step with lib/.
 */
export const EMAIL_TERMS =
  "Free months are not cash, can't be transferred, can be revoked if a referral turns out to be fraudulent or is later removed, and are honored at launch, when plans open. Nothing is charged today.";

/** The four "How it works" lines from the referral card (components/ReferAndEarn.tsx). */
export const HOW_IT_WORKS = [
  "Share your invite link",
  "Your friend gets 1 month free when they subscribe",
  "You receive 1 month free for each referral",
  "Refer 10 friends and get 12 months free",
] as const;

export const REFERRAL_COUNTS_WHEN =
  "A referral counts once your friend signs up with your link and confirms their own email.";

const LOGO_URL = `${CANONICAL_ORIGIN}/assets/prompt-launchpad-logo.png`;
const SIGN_OFF = "Prompt Launchpad";

/**
 * Branded layout: logo, body, optional personal link on its own line (easy to copy),
 * buttons, then a plain "Prompt Launchpad" sign-off. No personal name or address.
 * `invite` is rendered as selectable text in a box and as a plain text line.
 */
function message(
  subject: string,
  body: string,
  links: { label: string; url: string }[],
  unsubscribe: string,
  invite?: { intro: string; url: string; after: string },
) {
  const inviteText = invite ? `\n\n${invite.intro}\n${invite.url}\n\n${invite.after}` : "";
  const text = `${body}${inviteText}\n\n${links.map(l => `${l.label}: ${l.url}`).join("\n")}\n\n${SIGN_OFF}\nOpt out: ${unsubscribe}`;
  const p = (t: string) => `<p style="margin:0 0 16px;line-height:1.55">${escapeHtml(t).replace(/\n/g, "<br>")}</p>`;
  const inviteHtml = invite
    ? p(invite.intro)
      + `<p style="margin:0 0 16px;padding:12px 14px;background:#f4f4f5;border:1px solid #e4e4e7;border-radius:8px;font-family:Menlo,Consolas,monospace;font-size:14px;word-break:break-all;-webkit-user-select:all;user-select:all">`
      + `<a href="${escapeHtml(invite.url)}" style="color:#111;text-decoration:none">${escapeHtml(invite.url)}</a></p>`
      + p(invite.after)
    : "";
  const html = `<div style="max-width:560px;margin:0 auto;padding:24px;font-family:Arial,Helvetica,sans-serif;color:#18181b;font-size:15px">`
    + `<p style="margin:0 0 20px"><img src="${escapeHtml(LOGO_URL)}" alt="Prompt Launchpad" width="56" height="56" style="display:block;border:0"></p>`
    + body.split("\n\n").map(p).join("")
    + inviteHtml
    + links.map(l => `<p style="margin:0 0 16px"><a href="${escapeHtml(l.url)}" style="display:inline-block;padding:10px 18px;background:#111;color:#fff;text-decoration:none;border-radius:8px">${escapeHtml(l.label)}</a></p>`).join("")
    + `<p style="margin:24px 0 4px;font-weight:bold">${SIGN_OFF}</p>`
    + `<p style="margin:0;font-size:12px;color:#71717a"><a href="${escapeHtml(unsubscribe)}" style="color:#71717a">Opt out of the waitlist</a></p>`
    + `</div>`;
  return { subject, text, html };
}

export function emailContent(config: DeliveryConfig, job: DeliveryJob) {
  if (config.site_url !== CANONICAL_ORIGIN) throw new Error("email_unavailable");
  const unsubscribe = `${config.site_url}/unsubscribe?token=${encodeURIComponent(job.unsubscribe_token)}`;

  if (job.kind === "welcome") {
    if (!job.referral_code || !REF_CODE.test(job.referral_code)) throw new Error("email_unavailable");
    const invite = `${config.site_url}/?ref=${encodeURIComponent(job.referral_code)}`;
    const referralCard = `${config.site_url}/#refer`;
    const body = [
      "Your email is confirmed and you're on the Prompt Launchpad waitlist.",
      `Referrals in short:\n${HOW_IT_WORKS.map(line => `- ${line}`).join("\n")}\n${REFERRAL_COUNTS_WHEN}`,
    ].join("\n\n");
    return message(
      "You're on the Prompt Launchpad waitlist",
      body,
      [{ label: "See the referral card on the site", url: referralCard }, { label: "Open your invite link", url: invite }],
      unsubscribe,
      { intro: "Your personal invite link (select and copy). Share it with friends; it never expires:", url: invite, after: EMAIL_TERMS },
    );
  }

  if (!job.token || !CONFIRM_TOKEN.test(job.token)) throw new Error("email_unavailable");
  // The link opens the homepage, which confirms in the background. The token sits in
  // the fragment, so it never reaches server logs or a Referer header.
  const link = `${config.site_url}/#confirm=${encodeURIComponent(job.token)}`;
  const lead = job.referred
    ? "Confirm your email to finish joining Prompt Launchpad. You came through a friend's invite link: confirming your email is what makes their referral count."
    : "Confirm your email to finish joining Prompt Launchpad.";
  const body = [
    `${lead} Use the Confirm email button below. It is a one-time confirmation link and expires in 24 hours.`,
    "Your personal invite link is a different link. Once you confirm, it appears in the referral section of the site and we email it to you. It is yours to share and it never expires.",
    "If you didn't ask for this, ignore it or opt out below.",
  ].join("\n\n");
  return message("Confirm your email for Prompt Launchpad", body, [{ label: "Confirm email", url: link }], unsubscribe);
}

export type DeliveryJob = {
  id: string; to: string; kind: "referral_confirmation";
  token: string; referral_code: string | null; unsubscribe_token: string; referred: boolean;
};
export type DeliveryConfig = { api_key: string | null; from_email: string | null; site_url: string | null };
export type Dependencies = {
  rpc: (name: string, args?: Record<string, unknown>) => Promise<any>;
  validateKey: (key: string) => Promise<boolean>;
  hashIp: (ip: string) => Promise<string>;
  /** Sends one confirmation email through Resend and returns the provider message id. */
  sendEmail?: (config: DeliveryConfig, job: DeliveryJob) => Promise<string>;
  /** Runs delivery after the response so its latency cannot reveal whether mail was sent. */
  defer?: (task: Promise<unknown>) => void;
  log?: (message: string) => void;
};

const TOKEN = /^(?:[a-f0-9]{48}|[a-f0-9]{64})$/;
const CONFIRM_TOKEN = /^[a-f0-9]{64}$/;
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
    && job.kind === "referral_confirmation" && typeof job.to === "string" && validEmail(job.to)
    && typeof job.token === "string" && CONFIRM_TOKEN.test(job.token)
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
      const configured = !!config?.api_key && !!config?.from_email && config?.site_url === CANONICAL_ORIGIN;
      if (!configured || !deps.sendEmail) {
        log("referral confirmation email skipped: Resend is not configured in Supabase Vault");
        await deps.rpc("record_waitlist_delivery", { p_job_id: job.id, p_succeeded: false, p_provider_id: null }).catch(() => {});
        return;
      }
      try {
        const providerId = await deps.sendEmail(config!, job);
        await deps.rpc("record_waitlist_delivery", { p_job_id: job.id, p_succeeded: true, p_provider_id: providerId });
      } catch {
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
      if (!["join", "verify", "unsubscribe", "invite", "confirm"].includes(String(action))) return reply(400, { error: "invalid_request" });
      // The legacy verification action stays retired; /confirm uses its own action.
      if (action === "verify") return reply(410, { error: "verification_not_required" });
      if ((action === "join" || action === "invite") && !validEmail(input.email)) return reply(400, { error: "invalid_email" });
      if (action === "unsubscribe" && (typeof input.token !== "string" || !TOKEN.test(input.token))) return reply(400, { error: "invalid_token" });
      if (action === "confirm" && (typeof input.token !== "string" || !CONFIRM_TOKEN.test(input.token))) return reply(400, { error: "invalid_token" });
      if (action === "join" && input.referral != null && (typeof input.referral !== "string" || input.referral.length > 64)) return reply(400, { error: "invalid_referral" });
      if ((action === "join" || action === "invite") && input.website) return reply(202, { status: "accepted" });

      let result;
      if (action === "join" || action === "invite") {
        const ip = trustedClientIp(request);
        if (!ip) return reply(503, { error: "client_ip_unavailable" });
        const email = (input.email as string).trim().toLowerCase();
        const ipHash = await deps.hashIp(ip);
        result = action === "join"
          ? await deps.rpc("request_waitlist_capture", { p_email: email, p_referred_by: input.referral || null, p_ip_hash: ipHash })
          : await deps.rpc("request_invite_verification", { p_email: email, p_ip_hash: ipHash });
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
 * adds the Resend secrets. Follows his wording rules: "credit toward your first
 * paid months when plans open", never "free month"; standing terms always present.
 * tests/referral-rewards-copy.test.mjs keeps the terms in step with lib/.
 */
export const EMAIL_TERMS =
  "Credit is not cash, can't be transferred, can be revoked if a referral turns out to be fraudulent, and is honored at launch. No plan exists yet and nothing is charged.";

export function emailContent(config: DeliveryConfig, job: DeliveryJob) {
  if (config.site_url !== CANONICAL_ORIGIN) throw new Error("email_unavailable");
  const unsubscribe = `${config.site_url}/unsubscribe?token=${encodeURIComponent(job.unsubscribe_token)}`;
  const link = `${config.site_url}/confirm?token=${encodeURIComponent(job.token)}`;
  const lead = job.referred
    ? "Confirm your email to finish joining Prompt Launchpad through a friend's invite. Once you confirm, this referral may earn credit toward your first paid months when plans open, within the program limits."
    : "Confirm your email to get your personal Prompt Launchpad invite link. It appears once you open the confirmation link.";
  const body = `${lead}\n\nThis link works once and expires in 24 hours. If you didn't ask for this, ignore it or opt out below.\n\n${EMAIL_TERMS}`;
  const text = `${body}\n\nConfirm: ${link}\nOpt out: ${unsubscribe}`;
  return {
    subject: "Confirm your email for Prompt Launchpad",
    text,
    html: `<p>${escapeHtml(body).replace(/\n/g, "<br>")}</p><p><a href="${escapeHtml(link)}">Confirm email</a></p><p><a href="${escapeHtml(unsubscribe)}">Opt out of the waitlist</a></p>`,
  };
}

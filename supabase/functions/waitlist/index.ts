import { createHandler, emailContent } from "./handler.ts";
import { sendSmtp } from "./smtp.ts";

const baseUrl = Deno.env.get("SUPABASE_URL")!;
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const approvedKeys = new Map<string, number>();

const handler = createHandler({
  async rpc(name, args = {}) {
    const response = await fetch(`${baseUrl}/rest/v1/rpc/${name}`, {
      method: "POST", headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, "Content-Type": "application/json" },
      body: JSON.stringify(args), signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      const safe = ["invalid_email", "invalid_referral", "invalid_token"].find(value => body.message === value);
      throw new Error(safe ?? "database_unavailable");
    }
    return response.json();
  },
  async validateKey(key) {
    if ((approvedKeys.get(key) ?? 0) > Date.now()) return true;
    const response = await fetch(`${baseUrl}/auth/v1/settings`, { headers: { apikey: key }, signal: AbortSignal.timeout(5000) });
    if (!response.ok) return false;
    if (approvedKeys.size > 16) approvedKeys.clear();
    approvedKeys.set(key, Date.now() + 60000);
    return true;
  },
  async hashIp(ip) {
    const encoder = new TextEncoder();
    const key = await crypto.subtle.importKey("raw", encoder.encode(serviceKey), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(ip));
    return Array.from(new Uint8Array(signature), b => b.toString(16).padStart(2, "0")).join("");
  },
  async sendEmail(config, job) {
    const message = emailContent(config, job);
    if (config.provider === "smtp") {
      return await sendSmtp({
        host: "smtp.gmail.com", port: 465, user: config.smtp_user!, password: config.smtp_password!,
        fromName: config.smtp_from_name || "Prompt Launchpad", to: job.to, ...message,
        // Implicit TLS on 465: Supabase Edge blocks outbound 25 and 587.
        connect: (hostname, port) => Deno.connectTls({ hostname, port }),
      });
    }
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST", headers: { Authorization: `Bearer ${config.api_key}`, "Content-Type": "application/json", "Idempotency-Key": `waitlist-${job.id}` },
      body: JSON.stringify({ from: config.from_email, to: [job.to], ...message }), signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error("email_delivery_unavailable");
    const body = await response.json();
    if (typeof body.id !== "string") throw new Error("email_delivery_unavailable");
    return body.id;
  },
  // Supabase Edge Runtime keeps the isolate alive for background work.
  defer(task) {
    const runtime = (globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }).EdgeRuntime;
    if (runtime?.waitUntil) runtime.waitUntil(task); else void task;
  },
});

Deno.serve(handler);

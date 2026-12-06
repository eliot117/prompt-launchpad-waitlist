/**
 * Minimal SMTP client for Gmail over implicit TLS (smtp.gmail.com:465).
 * Supabase Edge Functions block outbound ports 25 and 587, so STARTTLS is not
 * an option; 465 is allowed. No dependencies, so it also runs under Node tests
 * against a local fake server: the caller supplies `connect`.
 *
 * The app password is only ever held in memory for the AUTH command. It is never
 * logged, never put in an error message and never returned.
 */
export interface SmtpConn {
  read(p: Uint8Array): Promise<number | null>;
  write(p: Uint8Array): Promise<number>;
  close(): void;
}

export type SmtpOptions = {
  host: string; port: number; user: string; password: string; fromName: string;
  to: string; subject: string; text: string; html: string;
  connect: (host: string, port: number) => Promise<SmtpConn>;
  timeoutMs?: number;
  /** Test hook: fixed Message-ID domain/time. */
  now?: () => Date;
};

const enc = new TextEncoder();
const dec = new TextDecoder();
const SAFE_ADDRESS = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)+$/;

function b64(text: string): string {
  const bytes = enc.encode(text);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

function wrap76(value: string): string {
  return value.replace(/(.{76})/g, "$1\r\n");
}

function encodedWord(text: string): string {
  return /^[\x20-\x7e]*$/.test(text) && !/[=?"\\]/.test(text) ? text : `=?UTF-8?B?${b64(text)}?=`;
}

export function buildMime(o: Pick<SmtpOptions, "user" | "fromName" | "to" | "subject" | "text" | "html">, messageId: string, date: Date): string {
  const boundary = `=_pl_${messageId.replace(/[^A-Za-z0-9]/g, "").slice(0, 24)}`;
  const part = (type: string, body: string) =>
    `--${boundary}\r\nContent-Type: ${type}; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${wrap76(b64(body))}\r\n`;
  return [
    `From: ${encodedWord(o.fromName)} <${o.user}>`,
    `To: <${o.to}>`,
    `Subject: ${encodedWord(o.subject)}`,
    `Date: ${date.toUTCString().replace("GMT", "+0000")}`,
    `Message-ID: <${messageId}>`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    "",
    part("text/plain", o.text) + part("text/html", o.html) + `--${boundary}--`,
    "",
  ].join("\r\n");
}

export async function sendSmtp(o: SmtpOptions): Promise<string> {
  // Reject anything that could inject SMTP commands or headers.
  if (!SAFE_ADDRESS.test(o.user) || !SAFE_ADDRESS.test(o.to) || /[\r\n]/.test(o.fromName + o.subject)) throw new Error("smtp_invalid_input");
  const password = o.password.replace(/\s+/g, "");
  if (!password || /[\r\n\0]/.test(password)) throw new Error("smtp_invalid_input");

  const now = (o.now ?? (() => new Date()))();
  const messageId = `${crypto.randomUUID()}@${o.user.split("@")[1]}`;
  const timeoutMs = o.timeoutMs ?? 20000;
  let conn: SmtpConn | null = null;
  let timedOut = false;
  let buffer = "";
  // One deadline for the whole exchange, including opening the connection.
  let expire: (e: Error) => void = () => {};
  // Rejects at the deadline so a read that close() does not interrupt cannot hang the send.
  const deadline = new Promise<never>((_, reject) => { expire = reject; });
  deadline.catch(() => {});
  const timer = setTimeout(() => { timedOut = true; expire(new Error("smtp_timeout")); try { conn?.close(); } catch { /* already closed */ } }, timeoutMs);
  const pending = o.connect(o.host, o.port);
  const opened = await Promise.race([
    pending,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error("smtp_timeout")), timeoutMs + 50)),
  ]).catch((e) => {
    // A connection that opens after the deadline must not be left dangling.
    pending.then((late) => { try { late.close(); } catch { /* already closed */ } }, () => {});
    clearTimeout(timer);
    throw e;
  });
  conn = opened;
  const c = opened;
  async function writeAll(bytes: Uint8Array) {
    let off = 0;
    while (off < bytes.length) off += await c.write(bytes.subarray(off));
  }

  async function reply(): Promise<{ code: number }> {
    for (;;) {
      const lines = buffer.split("\r\n");
      // A complete reply ends with a line "NNN text" (space, not dash) followed by CRLF.
      for (let i = 0; i < lines.length - 1; i++) {
        if (/^\d{3} /.test(lines[i]) || /^\d{3}$/.test(lines[i])) {
          const code = Number(lines[i].slice(0, 3));
          buffer = lines.slice(i + 1).join("\r\n");
          return { code };
        }
      }
      const chunk = new Uint8Array(4096);
      const n = await Promise.race([c.read(chunk), deadline]);
      if (n === null) throw new Error(timedOut ? "smtp_timeout" : "smtp_connection_closed");
      buffer += dec.decode(chunk.subarray(0, n), { stream: true });
      if (buffer.length > 65536) throw new Error("smtp_protocol_error");
    }
  }
  async function send(line: string) { await writeAll(enc.encode(`${line}\r\n`)); }
  async function expect(ok: number[], what: string) {
    const { code } = await reply();
    if (!ok.includes(code)) throw new Error(`smtp_${what}_rejected_${code}`);
  }

  try {
    await expect([220], "greeting");
    await send("EHLO prompt-launchpad.local");
    await expect([250], "ehlo");
    await send("AUTH LOGIN");
    await expect([334], "auth");
    await send(b64(o.user));
    await expect([334], "auth");
    await send(b64(password));
    await expect([235], "auth");
    await send(`MAIL FROM:<${o.user}>`);
    await expect([250], "mail");
    await send(`RCPT TO:<${o.to}>`);
    await expect([250, 251], "rcpt");
    await send("DATA");
    await expect([354], "data");
    const mime = buildMime(o, messageId, now).replace(/^\./gm, "..");
    await writeAll(enc.encode(`${mime}\r\n.\r\n`));
    await expect([250], "send");
    await send("QUIT").catch(() => {});
    return messageId;
  } finally {
    clearTimeout(timer);
    try { c.close(); } catch { /* already closed */ }
  }
}

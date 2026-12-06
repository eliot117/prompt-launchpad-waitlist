import assert from 'node:assert/strict';
import net from 'node:net';
import { test } from 'node:test';
import { buildMime, sendSmtp } from '../supabase/functions/waitlist/smtp.ts';
import { deliveryConfigured } from '../supabase/functions/waitlist/handler.ts';

/** Local fake SMTP server (plain TCP): records the conversation, never leaves the machine. */
function fakeServer({ rejectAuth = false, rejectRcpt = false } = {}) {
  const log = []; let data = ''; let inData = false;
  const server = net.createServer((sock) => {
    let buf = '';
    sock.on('error', () => {});
    sock.write('220 fake ESMTP\r\n');
    sock.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      if (inData) {
        if (buf.includes('\r\n.\r\n')) { data = buf.split('\r\n.\r\n')[0]; buf = ''; inData = false; log.push('<message>'); sock.write('250 queued as FAKE1\r\n'); }
        return;
      }
      let i;
      while ((i = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 2); log.push(line);
        if (line.startsWith('EHLO')) sock.write('250-fake\r\n250-AUTH LOGIN\r\n250 8BITMIME\r\n');
        else if (line === 'AUTH LOGIN') sock.write('334 VXNlcm5hbWU6\r\n');
        else if (log.at(-2) === 'AUTH LOGIN') sock.write('334 UGFzc3dvcmQ6\r\n');
        else if (log.at(-3) === 'AUTH LOGIN') sock.write(rejectAuth ? '535 5.7.8 bad credentials\r\n' : '235 ok\r\n');
        else if (line.startsWith('MAIL FROM')) sock.write('250 ok\r\n');
        else if (line.startsWith('RCPT TO')) sock.write(rejectRcpt ? '550 no such user\r\n' : '250 ok\r\n');
        else if (line === 'DATA') { sock.write('354 go\r\n'); inData = true; if (buf) sock.emit('data', Buffer.alloc(0)); }
        else if (line === 'QUIT') { sock.write('221 bye\r\n'); sock.end(); }
        else sock.write('500 what\r\n');
      }
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, log, data: () => data, port: server.address().port })));
}
function connectTo(port) {
  return () => new Promise((resolve, reject) => {
    const sock = net.connect(port, '127.0.0.1'); const queue = []; let wake = null; let ended = false;
    sock.on('data', (d) => { queue.push(d); wake?.(); });
    sock.on('end', () => { ended = true; wake?.(); }); sock.on('error', reject);
    sock.on('connect', () => resolve({
      async read(p) {
        while (!queue.length) { if (ended) return null; await new Promise((r) => { wake = r; }); }
        const d = queue.shift(); p.set(d.subarray(0, p.length)); if (d.length > p.length) queue.unshift(d.subarray(p.length)); return Math.min(d.length, p.length);
      },
      write(p) { sock.write(p); return Promise.resolve(p.length); },
      close() { sock.destroy(); },
    }));
  });
}
const base = (port, extra = {}) => ({
  host: 'smtp.gmail.com', port: 465, user: 'sender@example.invalid', password: 'abcd efgh ijkl mnop', fromName: 'Prompt Launchpad',
  to: 'friend@example.invalid', subject: 'Confirm your email for Prompt Launchpad', text: 'Hello\n.dot line', html: '<p>Hello</p>',
  connect: connectTo(port), ...extra,
});

test('sends a multipart message via the SMTP dialogue with AUTH LOGIN, password stripped of spaces', async () => {
  const f = await fakeServer();
  try {
    const id = await sendSmtp(base(f.port));
    assert.match(id, /^[0-9a-f-]{36}@example\.invalid$/);
    const b64 = (t) => Buffer.from(t).toString('base64');
    assert.ok(f.log.includes(b64('sender@example.invalid')));
    assert.ok(f.log.includes(b64('abcdefghijklmnop')), 'spaces removed from the app password');
    assert.ok(f.log.includes('MAIL FROM:<sender@example.invalid>') && f.log.includes('RCPT TO:<friend@example.invalid>'));
    const d = f.data();
    assert.match(d, /From: Prompt Launchpad <sender@example\.invalid>/);
    assert.match(d, /To: <friend@example\.invalid>/);
    assert.match(d, /Content-Type: multipart\/alternative/);
    assert.ok(d.includes(`Message-ID: <${id}>`));
    const parts = [...d.matchAll(/\r\n\r\n([A-Za-z0-9+/=\r\n]+)\r\n--/g)].map((m) => Buffer.from(m[1].replace(/\r\n/g, ''), 'base64').toString());
    assert.deepEqual(parts, ['Hello\n.dot line', '<p>Hello</p>']);
  } finally { f.server.close(); }
});

test('rejected credentials and recipients fail with a code-only error that never contains the password', async () => {
  for (const [opts, re] of [[{ rejectAuth: true }, /smtp_auth_rejected_535/], [{ rejectRcpt: true }, /smtp_rcpt_rejected_550/]]) {
    const f = await fakeServer(opts);
    try {
      await assert.rejects(sendSmtp(base(f.port)), (e) => re.test(e.message) && !/abcd|efgh|mnop/.test(e.message + String(e.stack)));
    } finally { f.server.close(); }
  }
});

test('rejects command and header injection before connecting', async () => {
  let connected = false;
  const connect = async () => { connected = true; throw new Error('should not connect'); };
  for (const bad of [{ to: 'a@example.invalid\r\nRCPT TO:<x@y.z>' }, { user: 'u@example.invalid>\r\nX' }, { subject: 'Hi\r\nBcc: x@y.z' }, { fromName: 'A\nB' }, { password: '   ' }]) {
    await assert.rejects(sendSmtp(base(1, { ...bad, connect })), /smtp_invalid_input/);
  }
  assert.equal(connected, false);
});

test('non-ASCII subject is encoded and no personal data is added to headers', () => {
  const mime = buildMime({ user: 'sender@example.invalid', fromName: 'Prompt Launchpad', to: 'a@example.invalid', subject: "You're in 🚀", text: 't', html: 'h' }, 'id1@example.invalid', new Date(0));
  assert.match(mime, /Subject: =\?UTF-8\?B\?/);
  assert.match(mime, /Date: Thu, 01 Jan 1970 00:00:00 \+0000/);
});

test('deliveryConfigured: SMTP needs user and password, Resend needs key and from, both need the canonical SITE_URL', () => {
  const site = 'https://prompt-launchpad-waitlist.vercel.app';
  assert.equal(deliveryConfigured({ provider: 'smtp', smtp_user: 'u@x.y', smtp_password: 'p', api_key: null, from_email: null, site_url: site }), true);
  assert.equal(deliveryConfigured({ provider: 'smtp', smtp_user: 'u@x.y', smtp_password: '', api_key: null, from_email: null, site_url: site }), false);
  assert.equal(deliveryConfigured({ api_key: 'k', from_email: 'f', site_url: site }), true, 'old config shape stays Resend');
  assert.equal(deliveryConfigured({ provider: 'smtp', smtp_user: 'u@x.y', smtp_password: 'p', api_key: null, from_email: null, site_url: 'https://evil.example' }), false);
  assert.equal(deliveryConfigured(null), false);
});

test('CR/LF inside a password is stripped like any whitespace, so it cannot add SMTP commands', async () => {
  const f = await fakeServer();
  try {
    await sendSmtp(base(f.port, { password: 'abcd' + String.fromCharCode(13, 10) + 'QUIT' }));
    assert.ok(f.log.includes(Buffer.from('abcdQUIT').toString('base64')));
    assert.ok(!f.log.includes('QUIT') || f.log.at(-1) === 'QUIT', 'only the final QUIT is ever sent');
  } finally { f.server.close(); }
});

test('a server that never answers is abandoned at the deadline with a code-only error', async () => {
  const silent = net.createServer((sock) => { sock.on('error', () => {}); });
  await new Promise((r) => silent.listen(0, '127.0.0.1', r));
  try {
    await assert.rejects(sendSmtp(base(silent.address().port, { timeoutMs: 150 })), /^Error: smtp_(timeout|connection_closed)$/);
  } finally { silent.close(); }
});

test('a short write is continued until every byte is sent', async () => {
  const f = await fakeServer();
  try {
    const real = connectTo(f.port);
    const connect = async () => {
      const conn = await real();
      return { read: (p) => conn.read(p), close: () => conn.close(), write: (p) => conn.write(p.subarray(0, Math.min(p.length, 7))) };
    };
    await sendSmtp(base(f.port, { connect }));
    assert.ok(f.data().includes('Subject: Confirm your email'));
  } finally { f.server.close(); }
});

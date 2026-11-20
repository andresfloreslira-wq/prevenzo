// Cliente SMTP mínimo (sin dependencias): TLS directo (465), STARTTLS (587) o sin cifrar (solo relays locales).
// Sirve con el correo del hosting (cPanel), Gmail/Workspace con clave de aplicación, Microsoft 365, etc.
import net from 'node:net';
import tls from 'node:tls';
import os from 'node:os';
import { randomUUID } from 'node:crypto';

const EMAIL_RE = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]+$/;
export const isEmail = (v) => typeof v === 'string' && v.length <= 254 && EMAIL_RE.test(v);

const noBreaks = (s) => String(s ?? '').replace(/[\r\n]+/g, ' ').trim();
const encodeHeader = (s) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, 'utf8').toString('base64')}?=`);
const base64Lines = (s) => Buffer.from(s, 'utf8').toString('base64').replace(/.{1,76}/g, '$&\r\n');

export function buildMessage({ from, fromName, to, subject, text, html = null, now = new Date() }) {
  const domain = from.split('@')[1];
  const boundary = `b_${randomUUID()}`;
  const headers = [
    `From: ${fromName ? `${encodeHeader(noBreaks(fromName))} <${from}>` : from}`,
    `To: ${to}`,
    `Subject: ${encodeHeader(noBreaks(subject))}`,
    `Date: ${now.toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: <${randomUUID()}@${domain}>`,
    'MIME-Version: 1.0',
  ];
  if (!html) {
    return `${headers.join('\r\n')}\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${base64Lines(text)}`;
  }
  return `${headers.join('\r\n')}\r\nContent-Type: multipart/alternative; boundary="${boundary}"\r\n\r\n`
    + `--${boundary}\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${base64Lines(text)}`
    + `--${boundary}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${base64Lines(html)}`
    + `--${boundary}--\r\n`;
}

// Lector de respuestas SMTP (admite respuestas de varias líneas "250-...").
function reader(socket) {
  let buffer = '';
  let waiting = null;
  const lines = [];
  const pump = () => {
    if (!waiting) return;
    const idx = lines.findIndex((l) => /^\d{3} /.test(l) || /^\d{3}$/.test(l));
    if (idx < 0) return;
    const reply = lines.splice(0, idx + 1);
    const { resolve } = waiting;
    waiting = null;
    resolve({ code: Number(reply.at(-1).slice(0, 3)), text: reply.join('\n') });
  };
  const onData = (chunk) => {
    buffer += chunk.toString('utf8');
    const parts = buffer.split(/\r?\n/);
    buffer = parts.pop();
    lines.push(...parts);
    pump();
  };
  socket.on('data', onData);
  return {
    next: () => new Promise((resolve, reject) => { waiting = { resolve, reject }; pump(); }),
    detach: () => socket.off('data', onData),
    fail: (err) => { if (waiting) { const { reject } = waiting; waiting = null; reject(err); } },
  };
}

export class SmtpError extends Error {}

export async function sendMail(cfg, msg, { timeoutMs = 20000 } = {}) {
  const { host, port, security = 'tls', user = '', pass = '', from, fromName = '' } = cfg;
  if (!host || !port) throw new SmtpError('Falta el servidor de correo.');
  if (!isEmail(from)) throw new SmtpError('El remitente no es un correo válido.');
  if (!isEmail(msg.to)) throw new SmtpError('El destinatario no es un correo válido.');

  let socket = security === 'tls'
    ? tls.connect({ host, port: Number(port), servername: host })
    : net.connect({ host, port: Number(port) });
  let rd = reader(socket);
  const timer = setTimeout(() => { const e = new SmtpError('El servidor de correo no respondió a tiempo.'); rd.fail(e); socket.destroy(); }, timeoutMs);
  const onError = (err) => rd.fail(new SmtpError(`No se pudo conectar al servidor de correo: ${err.message}`));
  socket.on('error', onError);

  const cmd = async (line, ok) => {
    if (line !== null) socket.write(`${line}\r\n`);
    const r = await rd.next();
    if (!ok.includes(r.code)) {
      const shown = line && line.startsWith('AUTH') ? 'AUTH' : (line ?? 'conexión');
      throw new SmtpError(`El servidor de correo rechazó "${shown.split(' ')[0]}": ${r.text.split('\n').at(-1)}`);
    }
    return r;
  };

  try {
    await cmd(null, [220]);
    const helo = os.hostname().replace(/[^a-zA-Z0-9.-]/g, '') || 'localhost';
    let ehlo = await cmd(`EHLO ${helo}`, [250]);
    if (security === 'starttls') {
      if (!/STARTTLS/i.test(ehlo.text)) throw new SmtpError('El servidor no ofrece STARTTLS. Prueba con TLS (puerto 465).');
      await cmd('STARTTLS', [220]);
      rd.detach();
      socket.off('error', onError);
      socket = tls.connect({ socket, servername: host });
      socket.on('error', onError);
      await new Promise((resolve, reject) => { socket.once('secureConnect', resolve); socket.once('error', reject); });
      rd = reader(socket);
      ehlo = await cmd(`EHLO ${helo}`, [250]);
    }
    if (user) {
      if (/AUTH[ =-][^\n]*PLAIN/i.test(ehlo.text) || !/AUTH/i.test(ehlo.text)) {
        await cmd(`AUTH PLAIN ${Buffer.from(`\u0000${user}\u0000${pass}`, 'utf8').toString('base64')}`, [235]);
      } else {
        await cmd('AUTH LOGIN', [334]);
        await cmd(Buffer.from(user, 'utf8').toString('base64'), [334]);
        await cmd(Buffer.from(pass, 'utf8').toString('base64'), [235]);
      }
    }
    await cmd(`MAIL FROM:<${from}>`, [250]);
    await cmd(`RCPT TO:<${msg.to}>`, [250, 251]);
    await cmd('DATA', [354]);
    // "Dot-stuffing": una línea que empieza con punto se duplica.
    const data = buildMessage({ from, fromName, ...msg }).replace(/\r\n\./g, '\r\n..');
    await cmd(`${data}\r\n.`, [250]);
    socket.write('QUIT\r\n');
    return { ok: true };
  } finally {
    clearTimeout(timer);
    socket.end();
  }
}

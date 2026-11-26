// Carga masiva de usuarios desde una planilla Excel (Nombres, Apellido, Cargo, Email, Teléfono) con correo de bienvenida.
// Dos pasos: revisar (no crea nada) y crear. La contraseña inicial, si se indica, es la misma para todos y cada
// persona debe cambiarla al entrar; sin contraseña inicial, cada persona recibe su enlace para crear la suya.
import { randomUUID } from 'node:crypto';
import { tx } from '../db.js';
import { HttpError } from './http.js';
import { readXlsx } from './xlsx-read.js';
import { isEmail } from './smtp.js';
import { normalizePhone } from './whatsapp.js';
import { generatePassword, hashPassword } from './security.js';
import { ensureStandardCargos } from './cargos.js';
import { WELCOME_HOURS, appUrl, createLink, mailer, platformMail, queueMail } from './accounts.js';
import { BRAND, button, emailLayout, toneFor } from './mail-template.js';

const MAX_ROWS = 500;
const norm = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();
const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const COLS = {
  first: ['nombres', 'nombre', 'nombre completo', 'nombres y apellidos'],
  last: ['apellido', 'apellidos', 'apellido paterno'],
  cargo: ['cargo', 'perfil', 'puesto'],
  email: ['email', 'e-mail', 'correo', 'correo electronico', 'mail'],
  phone: ['telefono', 'celular', 'fono', 'movil', 'whatsapp'],
};

// Lee la planilla: ubica la fila de títulos (la primera que tenga una columna de correo) y arma las filas.
export function parseUsersSheet(buf) {
  let rows;
  try { rows = readXlsx(buf); } catch (err) { throw new HttpError(400, err.message || 'No se pudo leer la planilla.'); }
  const at = rows.slice(0, 10).findIndex((r) => r.some((c) => COLS.email.includes(norm(c))));
  if (at < 0) throw new HttpError(400, 'La planilla debe tener una fila de títulos con las columnas Nombres, Apellido, Cargo y Email.');
  const head = rows[at].map(norm);
  const col = (k) => head.findIndex((h) => COLS[k].includes(h));
  const ix = { first: col('first'), last: col('last'), cargo: col('cargo'), email: col('email'), phone: col('phone') };
  if (ix.first < 0) throw new HttpError(400, 'Falta la columna «Nombres» en la planilla.');
  const out = [];
  rows.slice(at + 1).forEach((r, i) => {
    const get = (k) => (ix[k] >= 0 ? clean(r[ix[k]]) : '');
    const name = clean(`${get('first')} ${get('last')}`);
    const email = get('email').toLowerCase();
    if (!name && !email) return;
    out.push({ line: at + i + 2, name, email, cargo: get('cargo'), phone: get('phone') });
  });
  if (!out.length) throw new HttpError(400, 'La planilla no tiene personas bajo la fila de títulos.');
  if (out.length > MAX_ROWS) throw new HttpError(400, `La planilla tiene más de ${MAX_ROWS} personas: divídela en varias cargas.`);
  return out;
}

// Estado de cada fila contra la empresa: nuevo, ya existe (en esta u otra empresa), o con un dato por corregir.
export function reviewUsers(db, orgId, rows) {
  ensureStandardCargos(db, orgId);
  const cargos = new Map(db.prepare('SELECT id, name, base_role FROM job_profiles WHERE org_id = ?').all(orgId).map((c) => [norm(c.name), c]));
  const seen = new Set();
  const list = rows.map((r) => {
    const base = { line: r.line, name: r.name, email: r.email, cargo: r.cargo };
    if (!r.name) return { ...base, status: 'error', note: 'Falta el nombre' };
    if (!isEmail(r.email)) return { ...base, status: 'error', note: r.email ? 'El correo no es válido' : 'Falta el correo' };
    if (seen.has(r.email)) return { ...base, status: 'error', note: 'Correo repetido en la planilla' };
    seen.add(r.email);
    const existing = db.prepare('SELECT org_id FROM users WHERE email = ?').get(r.email);
    if (existing) return { ...base, status: 'existe', note: existing.org_id === orgId ? 'Ya tiene cuenta: no se modifica' : 'Ese correo ya tiene cuenta en otra empresa' };
    const cargo = cargos.get(norm(r.cargo));
    if (!cargo) return { ...base, status: 'error', note: r.cargo ? `El cargo «${r.cargo}» no existe en la empresa` : 'Falta el cargo' };
    if (cargo.base_role === 'mandante') return { ...base, status: 'error', note: 'Los clientes externos (mandantes) se crean uno a uno' };
    return { ...base, status: 'nuevo', note: '', cargo: cargo.name, _cargo: cargo, _phone: r.phone ? normalizePhone(r.phone) : null };
  });
  const org = db.prepare('SELECT name, max_users FROM organizations WHERE id = ?').get(orgId);
  const used = db.prepare('SELECT COUNT(*) AS n FROM users WHERE org_id = ? AND active = 1').get(orgId).n;
  const count = (s) => list.filter((x) => x.status === s).length;
  return {
    list, org_name: org.name,
    counts: { nuevo: count('nuevo'), existe: count('existe'), error: count('error') },
    missing_cargos: [...new Set(list.filter((x) => /no existe en la empresa/.test(x.note)).map((x) => x.cargo))],
    cap: { max: org.max_users ?? null, used, over: org.max_users ? Math.max(0, used + count('nuevo') - org.max_users) : 0 },
    mail_ready: Boolean(platformMail()),
  };
}

// Correo de bienvenida de una carga masiva: mensaje de quien invita, datos de acceso y primeros pasos.
export function bulkWelcomeEmail({ name, email, orgName, cargoName, message, signature, password = null, link = null, manual }) {
  const first = name.split(' ')[0];
  const app = appUrl();
  const subject = `${first}, bienvenido a Prevenzo · ${orgName}`;
  const row = (k, v) => `<tr><td style="padding:7px 0;color:${BRAND.muted};font-size:13px;width:38%">${k}</td><td style="padding:7px 0;font-size:15px;font-weight:700;color:${BRAND.ink};word-break:break-all">${v}</td></tr>`;
  const access = password
    ? `${row('Usuario', esc(email))}${row('Contraseña inicial', `<span style="display:inline-block;background:#fff7ec;border:1px dashed ${BRAND.orange};border-radius:8px;padding:4px 10px;font-family:Consolas,'Courier New',monospace;letter-spacing:.04em">${esc(password)}</span>`)}${row('Tu cargo', esc(cargoName))}`
    : `${row('Usuario', esc(email))}${row('Tu cargo', esc(cargoName))}`;
  const step = (n, t, d) => `<tr><td valign="top" style="padding:6px 12px 6px 0"><div style="width:28px;height:28px;border-radius:50%;background:${BRAND.green};color:#ffffff;font:700 14px/28px 'Segoe UI',Arial,sans-serif;text-align:center">${n}</div></td><td style="padding:6px 0;font-size:14px;line-height:1.5"><b>${t}</b><br><span style="color:${BRAND.muted}">${d}</span></td></tr>`;
  const inner = `<h1 style="font-size:24px;line-height:1.25;margin:0 0 4px;color:${BRAND.green}">¡Hola ${esc(first)}!</h1>
<p style="margin:0 0 16px;color:${BRAND.muted};font-size:15px">Ya tienes tu cuenta en Prevenzo, la herramienta de gestión de seguridad de <b style="color:${BRAND.ink}">${esc(orgName)}</b>.</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#e9f6f1;border-radius:14px;margin:0 0 18px"><tr><td style="padding:16px 18px;font-size:15px;line-height:1.6;color:${BRAND.ink}">
${esc(message).replace(/\n/g, '<br>')}
<div style="margin-top:10px;font-size:13px;font-weight:700;color:${BRAND.green}">${esc(signature)}</div></td></tr></table>
<div style="font:700 12px 'Segoe UI',Arial,sans-serif;letter-spacing:.08em;text-transform:uppercase;color:${BRAND.muted};margin:0 0 4px">Tus datos de acceso</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:2px solid ${BRAND.green};border-bottom:1px solid #e3ebe8;margin:0 0 6px">${access}</table>
${password
    ? `${button(app, 'Entrar a Prevenzo')}<p style="margin:0 0 16px;font-size:13px;color:${BRAND.muted};text-align:center">Por seguridad, al entrar por primera vez se te pedirá crear tu propia contraseña.</p>`
    : `<p style="margin:14px 0 0;font-size:14px">Crea tu contraseña con este botón (el enlace es personal, sirve una vez y dura ${WELCOME_HOURS} horas):</p>${button(link, 'Crear mi contraseña')}`}
<div style="font:700 12px 'Segoe UI',Arial,sans-serif;letter-spacing:.08em;text-transform:uppercase;color:${BRAND.muted};margin:8px 0 4px">Para partir</div>
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 14px">
${step(1, 'Entra desde tu celular', `Abre <a href="${app}" style="color:${BRAND.green};font-weight:700">${app.replace(/^https?:\/\//, '')}</a> con tu usuario${password ? ' y la contraseña inicial' : ''}.`)}
${step(2, 'Agrégalo a tu pantalla de inicio', 'Queda como una app más y funciona aunque no haya señal.')}
${step(3, 'Haz tu primer checklist', 'En «Checklist» eliges el tuyo y respondes punto por punto.')}
</table>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#fff7ec;border-radius:14px"><tr><td style="padding:14px 18px;font-size:14px;line-height:1.5">
<b style="color:#8a4b00">Manual de usuario</b><br>Paso a paso y con imágenes: <a href="${manual}" style="color:${BRAND.green};font-weight:700">abrir el manual</a>.</td></tr></table>`;
  const html = emailLayout({ title: '', body: inner, tone: toneFor('bienvenida') }).replace(/<h1 style="margin:14px 0 6px;[^"]*"><\/h1>/, '');
  const text = `Hola ${first}:\n\nYa tienes tu cuenta en Prevenzo, la herramienta de gestión de seguridad de ${orgName}.\n\n${message}\n${signature}\n\nUsuario: ${email}\n${password ? `Contraseña inicial: ${password}\nEntra en ${app} (al entrar se te pedirá crear tu propia contraseña).` : `Crea tu contraseña aquí (enlace personal, sirve una vez, dura ${WELCOME_HOURS} horas):\n${link}`}\nTu cargo: ${cargoName}\n\nManual de usuario: ${manual}\n\nPrevenzo · prevención que se ve`;
  return { subject, html, text };
}

// Crea las cuentas nuevas de la planilla y deja los correos en camino (se envían de a uno, en segundo plano).
export function importUsers(db, orgId, rows, { password = null, message, signature, sendEmail = true }) {
  const review = reviewUsers(db, orgId, rows);
  const fresh = review.list.filter((x) => x.status === 'nuevo');
  if (!fresh.length) throw new HttpError(400, 'No hay usuarios nuevos que crear en la planilla.');
  if (review.cap.over) throw new HttpError(409, `Tu plan permite ${review.cap.max} usuario(s) activo(s) y ya hay ${review.cap.used}: con esta carga sobran ${review.cap.over}. Pide ampliar el plan o quita filas.`);
  const created = tx(db, () => fresh.map((r) => {
    const id = randomUUID();
    db.prepare('INSERT INTO users (id, org_id, email, full_name, role, password_hash, must_change_password, cargo_id, phone) VALUES (?,?,?,?,?,?,1,?,?)')
      .run(id, orgId, r.email, r.name.slice(0, 160), r._cargo.base_role, hashPassword(password ?? generatePassword()), r._cargo.id, r._phone);
    return { id, name: r.name, email: r.email, cargo: r._cargo.name };
  }));
  const mail = sendEmail && Boolean(platformMail());
  if (mail) {
    const base = appUrl();
    const manual = `${base}/manuales/usuario.html`;
    const jobs = created.map((u) => () => queueMail(db, {
      to: u.email, kind: 'bienvenida',
      ...bulkWelcomeEmail({ name: u.name, email: u.email, orgName: review.org_name, cargoName: u.cargo, message, signature, password, link: password ? null : `${base}/restablecer.html#${createLink(db, u.id, 'welcome')}`, manual }),
    }));
    // De a uno y con una pausa corta: 50 correos de golpe hacen que el servidor de correo los rechace.
    importUsers.sending = (async () => {
      for (const job of jobs) {
        try { job(); await mailer.pending.at(-1); } catch { /* queda registrado en mail_log */ }
        await new Promise((r) => { setTimeout(r, importUsers.pauseMs); });
      }
    })();
  }
  return { created: created.length, skipped: review.counts.existe, errors: review.counts.error, emails: mail ? created.length : 0, mail_ready: review.mail_ready };
}
importUsers.pauseMs = 700;
importUsers.sending = null;

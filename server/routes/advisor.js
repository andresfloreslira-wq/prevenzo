// Panel del asesor: clientes con semáforo, bitácora de visitas e informe mensual (ver, imprimir, enviar).
import { randomUUID } from 'node:crypto';
import { HttpError, Reply } from '../lib/http.js';
import { email as emailField, isoDate, str, uuid } from '../lib/validate.js';
import { checkSignature } from '../lib/uploads.js';
import { reportPage } from '../lib/report-html.js';
import { queueMail } from '../lib/accounts.js';
import { clientList, monthLabel, monthlyReportHtml, prevMonth } from '../lib/advisor.js';
import { hasModule } from '../lib/modules.js';
import { RUBROS, TALKS, talkNotes } from '../lib/talk-library.js';
import { esc, fmtDate as fd } from '../lib/report-html.js';
import { gpsBlock, readGps } from '../lib/gps-block.js';

// El mandante (cliente externo) no ve el panel del asesor: tiene datos de todos los clientes y cotizaciones.
const READ = { perm: 'charlas.read', module: 'asesor' };
const WRITE = { perm: 'config.write', module: 'asesor' };
const ym = (v, today) => (/^\d{4}-\d{2}$/.test(v ?? '') ? v : today.slice(0, 7));
const site = (ctx, id) => {
  const s = ctx.db.prepare('SELECT * FROM sites WHERE id = ? AND org_id = ?').get(uuid(id, 'El cliente'), ctx.user.org_id);
  if (!s) throw new HttpError(404, 'El cliente no existe.');
  return s;
};

export function sendClientReport(db, orgId, siteId, period, today, { auto = false } = {}) {
  const r = monthlyReportHtml(db, orgId, siteId, period, today, { forEmail: true });
  if (!r?.site.contact_email) return { sent: false, reason: 'El cliente no tiene correo de contacto.' };
  const html = `<div style="font:14px/1.5 system-ui,sans-serif;color:#17211e;max-width:760px"><h1 style="font-size:20px;color:#1c5a4c;margin:0 0 4px">${r.title}</h1><p style="color:#5b6b66;margin:0 0 14px">${r.subtitle}</p>${r.body.replace(/<table>/g, '<table style="border-collapse:collapse;width:100%;font-size:13px" border="1" cellpadding="5">')}</div>`;
  const ok = queueMail(db, { to: r.site.contact_email, kind: 'informe-cliente', subject: `${r.title} · ${r.site.client_name || r.site.name}`, text: `Hola ${r.site.contact_name ?? ''}:\n\nAdjuntamos el informe de gestión preventiva de ${monthLabel(period)}. Si tu correo no muestra el formato, pídenos la versión PDF.\n\n${r.org.name}`, html });
  if (ok) db.prepare('INSERT OR REPLACE INTO advisor_reports (org_id, site_id, period, sent_to, sent_at, auto) VALUES (?,?,?,?,?,?)').run(orgId, siteId, period, r.site.contact_email, new Date().toISOString(), auto ? 1 : 0);
  return { sent: ok, to: r.site.contact_email, reason: ok ? null : 'El correo de la plataforma no está configurado.' };
}

// Envío automático: el día 1 (o después, si no se alcanzó) se manda el informe del mes anterior a cada cliente que lo tiene activado.
export function autoSendReports(db, today) {
  if (Number(today.slice(8, 10)) > 5) return 0;
  const period = prevMonth(today);
  let n = 0;
  for (const s of db.prepare(`SELECT s.id, s.org_id, o.modules FROM sites s JOIN organizations o ON o.id = s.org_id
      WHERE s.active = 1 AND s.report_auto = 1 AND s.contact_email IS NOT NULL AND o.active = 1 AND o.billing_status IN ('al_dia','atrasado')
      AND NOT EXISTS (SELECT 1 FROM advisor_reports r WHERE r.org_id = s.org_id AND r.site_id = s.id AND r.period = ?)`).all(period)) {
    if (!hasModule({ modules: s.modules }, 'asesor')) continue;
    if (sendClientReport(db, s.org_id, s.id, period, today, { auto: true }).sent) n += 1;
  }
  return n;
}

export default function register(router) {
  registerAdvisorExtras(router);
  router.add('GET', '/api/advisor/clients', READ, (ctx) => ({
    month: ctx.today.slice(0, 7), month_label: monthLabel(ctx.today.slice(0, 7)), clients: clientList(ctx.db, ctx.user.org_id, ctx.today),
    plan: ctx.db.prepare('SELECT max_sites, max_workers, max_users FROM organizations WHERE id = ?').get(ctx.user.org_id),
    reports: ctx.db.prepare('SELECT site_id, period, sent_to, sent_at, auto FROM advisor_reports WHERE org_id = ? ORDER BY sent_at DESC LIMIT 60').all(ctx.user.org_id),
  }));

  router.add('PUT', '/api/advisor/clients/:id', WRITE, (ctx) => {
    const s = site(ctx, ctx.params.id);
    const b = ctx.body;
    const contactEmail = b.contact_email !== undefined ? (b.contact_email ? emailField(b.contact_email) : null) : s.contact_email;
    const auto = b.report_auto !== undefined ? (b.report_auto ? 1 : 0) : s.report_auto;
    if (auto && !contactEmail) throw new HttpError(400, 'Para el envío automático indica el correo del contacto del cliente.');
    ctx.db.prepare('UPDATE sites SET client_name = ?, contact_name = ?, contact_email = ?, report_auto = ? WHERE id = ?')
      .run(b.client_name !== undefined ? str(b.client_name, 'El cliente', { max: 160, optional: true }) : s.client_name, b.contact_name !== undefined ? str(b.contact_name, 'El contacto', { max: 160, optional: true }) : s.contact_name, contactEmail, auto, s.id);
    return { ok: true };
  });

  router.add('GET', '/api/advisor/visits', READ, (ctx) => {
    const where = ctx.query.site ? ' AND v.site_id = ?' : '';
    const args = ctx.query.site ? [ctx.user.org_id, site(ctx, ctx.query.site).id] : [ctx.user.org_id];
    return { visits: ctx.db.prepare(`SELECT v.id, v.site_id, s.name AS site_name, s.client_name, v.visit_date, v.hours, v.activities, v.observations, v.contact_name, v.contact_signature IS NOT NULL AS signed, u.full_name AS advisor, v.lat, v.lon, v.gps_accuracy, v.gps_at
      FROM advisor_visits v JOIN sites s ON s.id = v.site_id LEFT JOIN users u ON u.id = v.created_by WHERE v.org_id = ?${where} ORDER BY v.visit_date DESC, v.created_at DESC LIMIT 200`).all(...args).map((v) => ({ ...v, signed: Boolean(v.signed) })) };
  });

  router.add('POST', '/api/advisor/visits', { perm: 'charlas.write', module: 'asesor' }, (ctx) => {
    const b = ctx.body;
    const s = site(ctx, b.site_id);
    const hours = b.hours === '' || b.hours === undefined || b.hours === null ? null : Number(String(b.hours).replace(',', '.'));
    if (hours !== null && !(hours > 0 && hours <= 24)) throw new HttpError(400, 'Las horas deben estar entre 0 y 24.');
    const gps = readGps(b, ctx.now());
    const id = randomUUID();
    ctx.db.prepare('INSERT INTO advisor_visits (id, org_id, site_id, visit_date, hours, activities, observations, contact_name, contact_signature, created_by, lat, lon, gps_accuracy, gps_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(id, ctx.user.org_id, s.id, isoDate(b.visit_date ?? ctx.today, 'La fecha'), hours, str(b.activities, 'Las actividades', { max: 3000 }), str(b.observations, 'Las observaciones', { max: 3000, optional: true }),
        str(b.contact_name, 'Quien recibe', { max: 160, optional: true }), b.contact_signature ? checkSignature(b.contact_signature) : null, ctx.user.id, gps.lat, gps.lon, gps.accuracy, gps.at);
    return new Reply(201, { id });
  });

  router.add('DELETE', '/api/advisor/visits/:id', WRITE, (ctx) => {
    const r = ctx.db.prepare('DELETE FROM advisor_visits WHERE id = ? AND org_id = ?').run(ctx.params.id, ctx.user.org_id);
    if (!r.changes) throw new HttpError(404, 'La visita no existe.');
    return { ok: true };
  });

  router.add('GET', '/api/advisor/report', READ, (ctx) => {
    const s = site(ctx, ctx.query.site);
    const r = monthlyReportHtml(ctx.db, ctx.user.org_id, s.id, ym(ctx.query.month, ctx.today), ctx.today);
    const org = ctx.db.prepare('SELECT name, rut, logo_data FROM organizations WHERE id = ?').get(ctx.user.org_id);
    return new Reply(200, reportPage({ org, title: r.title, subtitle: r.subtitle, body: r.body, client: { name: s.client_name || s.name, logo_data: s.logo_data } }), { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  });

  router.add('POST', '/api/advisor/report/send', WRITE, (ctx) => {
    const s = site(ctx, ctx.body.site_id);
    const r = sendClientReport(ctx.db, ctx.user.org_id, s.id, ym(ctx.body.month, ctx.today), ctx.today);
    if (!r.sent) throw new HttpError(400, r.reason);
    return r;
  });
}

// ───────── Agenda, biblioteca de charlas, actas y cotizaciones ─────────

const QSTATUS = { borrador: 'Borrador', enviada: 'Enviada', aceptada: 'Aceptada', rechazada: 'Rechazada' };
const money = (n, cur) => (cur === 'UF' ? `${Number(n).toLocaleString('es-CL', { maximumFractionDigits: 2 })} UF` : `$${Math.round(n).toLocaleString('es-CL')}`);

// Recordatorios de la agenda: el día anterior al asesor (y al cliente, si se pidió). Se llama desde el ciclo de avisos.
export function agendaReminders(db, today) {
  const tomorrow = new Date(Date.parse(`${today}T12:00:00Z`) + 86400000).toISOString().slice(0, 10);
  let n = 0;
  for (const a of db.prepare(`SELECT a.*, s.name AS site_name, s.client_name, s.contact_name, s.contact_email, s.address, o.name AS org_name, u.email AS advisor_email, u.full_name AS advisor
      FROM advisor_agenda a JOIN sites s ON s.id = a.site_id JOIN organizations o ON o.id = a.org_id LEFT JOIN users u ON u.id = a.created_by
      WHERE a.status = 'pendiente' AND a.reminded_at IS NULL AND a.date BETWEEN ? AND ? AND o.active = 1`).all(today, tomorrow)) {
    const when = `${a.date === today ? 'hoy' : 'mañana'} ${fd(a.date)}${a.time ? ` a las ${a.time}` : ''}`;
    if (a.advisor_email) queueMail(db, { to: a.advisor_email, kind: 'agenda', subject: `Visita ${when}: ${a.client_name || a.site_name}`, text: `Recordatorio: tienes visita ${when} a ${a.client_name || a.site_name}${a.address ? ` (${a.address})` : ''}.\n\nObjetivo: ${a.purpose}\n\nAl terminar, registra la visita en Prevenzo → Mis clientes para que quede en el informe mensual.` });
    if (a.notify_client && a.contact_email) queueMail(db, { to: a.contact_email, kind: 'agenda', subject: `Confirmación de visita de prevención ${when}`, text: `Hola ${a.contact_name ?? ''}:\n\nTe confirmamos la visita de prevención de riesgos ${when}${a.advisor ? ` con ${a.advisor}` : ''} (${a.org_name}).\n\nObjetivo: ${a.purpose}\n\nSi necesitas cambiarla, responde este correo.` });
    db.prepare('UPDATE advisor_agenda SET reminded_at = ? WHERE id = ?').run(new Date().toISOString(), a.id);
    n += 1;
  }
  return n;
}

export function registerAdvisorExtras(router) {
  router.add('GET', '/api/advisor/agenda', READ, (ctx) => ({
    agenda: ctx.db.prepare(`SELECT a.*, s.name AS site_name, s.client_name FROM advisor_agenda a JOIN sites s ON s.id = a.site_id
      WHERE a.org_id = ? AND (a.status = 'pendiente' OR a.date >= date(?, '-30 day')) ORDER BY a.date, a.time`).all(ctx.user.org_id, ctx.today),
  }));
  router.add('POST', '/api/advisor/agenda', WRITE, (ctx) => {
    const b = ctx.body; const s = site(ctx, b.site_id);
    if (b.time && !/^\d{2}:\d{2}$/.test(b.time)) throw new HttpError(400, 'La hora no es válida.');
    const id = randomUUID();
    ctx.db.prepare('INSERT INTO advisor_agenda (id, org_id, site_id, date, time, purpose, notify_client, created_by) VALUES (?,?,?,?,?,?,?,?)')
      .run(id, ctx.user.org_id, s.id, isoDate(b.date, 'La fecha'), b.time || null, str(b.purpose, 'El objetivo', { max: 500 }), b.notify_client ? 1 : 0, ctx.user.id);
    return new Reply(201, { id });
  });
  router.add('PATCH', '/api/advisor/agenda/:id', WRITE, (ctx) => {
    const a = ctx.db.prepare('SELECT * FROM advisor_agenda WHERE id = ? AND org_id = ?').get(ctx.params.id, ctx.user.org_id);
    if (!a) throw new HttpError(404, 'La visita agendada no existe.');
    const status = ['pendiente', 'realizada', 'cancelada'].includes(ctx.body.status) ? ctx.body.status : a.status;
    const date = ctx.body.date ? isoDate(ctx.body.date, 'La fecha') : a.date;
    ctx.db.prepare('UPDATE advisor_agenda SET status = ?, date = ?, time = ?, visit_id = COALESCE(?, visit_id), reminded_at = CASE WHEN ? <> date THEN NULL ELSE reminded_at END WHERE id = ?')
      .run(status, date, ctx.body.time !== undefined ? (ctx.body.time || null) : a.time, ctx.body.visit_id ?? null, date, a.id);
    return { ok: true };
  });

  router.add('GET', '/api/advisor/talks', READ, () => ({ rubros: RUBROS, talks: TALKS.map((t, i) => ({ id: i, ...t, notes: talkNotes(t) })) }));

  // Acta de visita (para entregar al cliente al terminar).
  router.add('GET', '/api/advisor/visits/:id/acta', READ, (ctx) => {
    const v = ctx.db.prepare(`SELECT v.*, s.name AS site_name, s.client_name, s.address, s.logo_data, u.full_name AS advisor FROM advisor_visits v JOIN sites s ON s.id = v.site_id LEFT JOIN users u ON u.id = v.created_by WHERE v.id = ? AND v.org_id = ?`).get(ctx.params.id, ctx.user.org_id);
    if (!v) throw new HttpError(404, 'La visita no existe.');
    const org = ctx.db.prepare('SELECT name, rut, logo_data FROM organizations WHERE id = ?').get(ctx.user.org_id);
    const body = `<div class="meta"><div><b>Cliente</b>${esc(v.client_name || v.site_name)}</div><div><b>Lugar</b>${esc(v.site_name)}${v.address ? ` · ${esc(v.address)}` : ''}</div><div><b>Fecha</b>${esc(fd(v.visit_date))}</div><div><b>Horas</b>${v.hours ?? '—'}</div><div><b>Asesor</b>${esc(v.advisor ?? '')}</div></div>
      <h2 style="font-size:14px">Actividades realizadas</h2><p style="white-space:pre-line">${esc(v.activities)}</p>
      ${v.observations ? `<h2 style="font-size:14px">Observaciones y compromisos</h2><p style="white-space:pre-line">${esc(v.observations)}</p>` : ''}
      <h2 style="font-size:14px">Ubicación de la visita</h2>${gpsBlock({ lat: v.lat, lon: v.lon, accuracy: v.gps_accuracy, at: v.gps_at, label: 'GPS al registrar la visita' })}
      <table style="margin-top:30px"><tr><td style="width:50%;text-align:center;border:0"><br><br>______________________<br>${esc(v.advisor ?? '')}<br>Asesor en prevención</td>
      <td style="width:50%;text-align:center;border:0">${v.contact_signature ? `<img class="sig" src="${esc(v.contact_signature)}" alt="Firma"><br>` : '<br><br>______________________<br>'}${esc(v.contact_name ?? '')}<br>Recibe por el cliente</td></tr></table>`;
    return new Reply(200, reportPage({ org, title: 'Acta de visita de prevención', subtitle: v.client_name || v.site_name, body, client: { name: v.client_name || v.site_name, logo_data: v.logo_data } }), { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  });

  // Cotizaciones de servicios al cliente.
  const cleanItems = (items) => {
    if (!Array.isArray(items) || !items.length || items.length > 40) throw new HttpError(400, 'Agrega entre 1 y 40 ítems.');
    return items.map((it) => {
      const qty = Number(String(it.qty ?? 1).replace(',', '.')); const price = Number(String(it.price ?? 0).replace(',', '.'));
      if (!(qty > 0 && qty < 100000) || !(price >= 0 && price < 1e10)) throw new HttpError(400, 'Revisa cantidades y precios.');
      return { desc: str(it.desc, 'La descripción', { max: 300 }), unit: String(it.unit ?? '').slice(0, 30), qty, price };
    });
  };
  const quoteOut = (q) => {
    const items = JSON.parse(q.items_json);
    const net = items.reduce((t, i) => t + i.qty * i.price, 0);
    return { ...q, items, items_json: undefined, net, status_label: QSTATUS[q.status] };
  };
  router.add('GET', '/api/advisor/quotes', READ, (ctx) => ({ quotes: ctx.db.prepare('SELECT * FROM advisor_quotes WHERE org_id = ? ORDER BY created_at DESC LIMIT 100').all(ctx.user.org_id).map(quoteOut), status: QSTATUS }));
  router.add('POST', '/api/advisor/quotes', WRITE, (ctx) => {
    const b = ctx.body; const id = randomUUID();
    const n = ctx.db.prepare('SELECT COUNT(*) AS n FROM advisor_quotes WHERE org_id = ?').get(ctx.user.org_id).n + 1;
    ctx.db.prepare('INSERT INTO advisor_quotes (id, org_id, number, client_name, client_rut, contact_name, contact_email, items_json, currency, valid_days, notes, created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(id, ctx.user.org_id, `COT-${ctx.today.slice(0, 4)}-${String(n).padStart(3, '0')}`, str(b.client_name, 'El cliente', { max: 160 }), str(b.client_rut, 'El RUT', { max: 20, optional: true }), str(b.contact_name, 'El contacto', { max: 160, optional: true }),
        b.contact_email ? emailField(b.contact_email) : null, JSON.stringify(cleanItems(b.items)), b.currency === 'UF' ? 'UF' : 'CLP', Math.max(1, Math.min(120, Number(b.valid_days) || 15)), str(b.notes, 'Las condiciones', { max: 3000, optional: true }), ctx.user.id);
    return new Reply(201, quoteOut(ctx.db.prepare('SELECT * FROM advisor_quotes WHERE id = ?').get(id)));
  });
  const loadQuote = (ctx) => { const q = ctx.db.prepare('SELECT * FROM advisor_quotes WHERE id = ? AND org_id = ?').get(ctx.params.id, ctx.user.org_id); if (!q) throw new HttpError(404, 'La cotización no existe.'); return q; };
  const quoteHtml = (ctx, q) => {
    const x = quoteOut(q); const org = ctx.db.prepare('SELECT name, rut, logo_data FROM organizations WHERE id = ?').get(ctx.user.org_id);
    const iva = x.currency === 'CLP' ? Math.round(x.net * 0.19) : x.net * 0.19;
    const body = `<div class="meta"><div><b>Cliente</b>${esc(x.client_name)}${x.client_rut ? ` · ${esc(x.client_rut)}` : ''}</div><div><b>Atención</b>${esc(x.contact_name ?? '—')}</div><div><b>Fecha</b>${esc(fd(x.created_at))}</div><div><b>Válida por</b>${x.valid_days} días</div></div>
      <table><thead><tr><th>Servicio</th><th>Cantidad</th><th>Precio unitario</th><th>Total</th></tr></thead><tbody>${x.items.map((i) => `<tr><td>${esc(i.desc)}</td><td>${i.qty} ${esc(i.unit)}</td><td>${money(i.price, x.currency)}</td><td>${money(i.qty * i.price, x.currency)}</td></tr>`).join('')}
      <tr><td colspan="3" style="text-align:right"><b>Neto</b></td><td><b>${money(x.net, x.currency)}</b></td></tr><tr><td colspan="3" style="text-align:right">IVA 19% (si corresponde)</td><td>${money(iva, x.currency)}</td></tr><tr><td colspan="3" style="text-align:right"><b>Total</b></td><td><b>${money(x.net + iva, x.currency)}</b></td></tr></tbody></table>
      ${x.notes ? `<h2 style="font-size:14px">Condiciones</h2><p style="white-space:pre-line">${esc(x.notes)}</p>` : ''}`;
    const site = x.site_id ? ctx.db.prepare('SELECT logo_data FROM sites WHERE id = ?').get(x.site_id) : null;
    return { x, org, html: reportPage({ org, title: `Cotización ${x.number}`, subtitle: x.client_name, body, client: site ? { name: x.client_name, logo_data: site.logo_data } : null }) };
  };
  router.add('GET', '/api/advisor/quotes/:id/view', READ, (ctx) => new Reply(200, quoteHtml(ctx, loadQuote(ctx)).html, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }));
  router.add('POST', '/api/advisor/quotes/:id/send', WRITE, (ctx) => {
    const q = loadQuote(ctx);
    if (!q.contact_email) throw new HttpError(400, 'La cotización no tiene correo del cliente.');
    const { x, org, html } = quoteHtml(ctx, q);
    const ok = queueMail(ctx.db, { to: q.contact_email, kind: 'cotizacion', subject: `Cotización ${x.number} · ${org.name}`, text: `Hola ${x.contact_name ?? ''}:\n\nTe enviamos la cotización ${x.number} de servicios de prevención de riesgos por ${money(x.net, x.currency)} + IVA. Válida por ${x.valid_days} días.\n\n${org.name}`, html: html.replace(/<script[^>]*><\/script>/g, '').replace(/<div class="bar">[\s\S]*?<\/div>/, '') });
    if (!ok) throw new HttpError(400, 'El correo de la plataforma no está configurado.');
    ctx.db.prepare("UPDATE advisor_quotes SET status = CASE WHEN status = 'borrador' THEN 'enviada' ELSE status END, sent_at = ? WHERE id = ?").run(ctx.now().toISOString(), q.id);
    return { ok: true };
  });
  // Aceptada: se puede crear el cliente (obra) directamente, si el plan tiene cupo.
  router.add('PATCH', '/api/advisor/quotes/:id', WRITE, (ctx) => {
    const q = loadQuote(ctx);
    const status = Object.keys(QSTATUS).includes(ctx.body.status) ? ctx.body.status : q.status;
    let siteId = q.site_id;
    if (status === 'aceptada' && ctx.body.create_client && !siteId) {
      const cap = ctx.db.prepare('SELECT max_sites FROM organizations WHERE id = ?').get(ctx.user.org_id).max_sites;
      const used = ctx.db.prepare('SELECT COUNT(*) AS n FROM sites WHERE org_id = ? AND active = 1').get(ctx.user.org_id).n;
      if (cap && used >= cap) throw new HttpError(409, `Tu plan permite ${cap} cliente(s) activo(s). Desactiva uno o amplía el plan.`);
      siteId = randomUUID();
      let name = q.client_name; let k = 2;
      while (ctx.db.prepare('SELECT 1 FROM sites WHERE org_id = ? AND name = ?').get(ctx.user.org_id, name)) name = `${q.client_name} (${k++})`;
      ctx.db.prepare('INSERT INTO sites (id, org_id, name, client_name, contact_name, contact_email) VALUES (?,?,?,?,?,?)').run(siteId, ctx.user.org_id, name, q.client_name, q.contact_name, q.contact_email);
    }
    ctx.db.prepare('UPDATE advisor_quotes SET status = ?, site_id = ? WHERE id = ?').run(status, siteId, q.id);
    return { ok: true, site_id: siteId };
  });
}

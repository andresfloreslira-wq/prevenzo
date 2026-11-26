import { HttpError, Reply } from '../lib/http.js';
import { toCsv } from '../lib/csv.js';
import { XLSX_MIME, toXlsx } from '../lib/xlsx.js';
import { buildZones, lastMonths } from './riskmap.js';
import { accidentCode, indicesData } from './accidents.js';
import { listIper } from './iper.js';
import { charlaDocHtml, permitDocHtml } from '../lib/field-docs.js';
import { CONTROL_TYPES, LEVEL_LABEL, PROBABILITY, CONSEQUENCE } from '../lib/iper.js';
import { esc, fmtDate, fmtDateTime, reportPage } from '../lib/report-html.js';
import { decorateFinding, requireSite, scopeClause } from '../lib/queries.js';
import { listWorkers } from '../lib/people.js';
import { computeKpis } from '../lib/kpis.js';
import { isoDate, oneOf } from '../lib/validate.js';
import { STATUSES } from '../lib/rules.js';
import { formatRut } from '../lib/rut.js';
import { gpsBlock, gpsInline, gpsOverview } from '../lib/gps-block.js';
import { eppTrace, workerProfile } from '../lib/worker-profile.js';

const SEVERITY = { critico: 'Crítico', grave: 'Grave', leve: 'Leve' };
const STATUS = { abierto: 'Abierto', en_ejecucion: 'En ejecución', por_verificar: 'Por verificar', cerrado: 'Cerrado' };
const LIGHT = { rojo: 'Vencido o falta', amarillo: 'Por vencer', verde: 'Vigente', na: 'No aplica a su cargo' };

const orgOf = (ctx) => ctx.db.prepare('SELECT id, name, rut, logo_data FROM organizations WHERE id = ?').get(ctx.user.org_id);
// Logo del cliente de la obra (si lo tiene), para imprimir junto al propio.
const clientOf = (ctx, siteId) => (siteId ? ctx.db.prepare('SELECT COALESCE(client_name, name) AS name, logo_data FROM sites WHERE id = ? AND org_id = ?').get(siteId, ctx.user.org_id) ?? null : null);
const htmlReply = (body) => new Reply(200, body, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
const csvReply = (rows, filename) => new Reply(200, toCsv(rows), { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${filename}"` });
const xlsxReply = (sheets, filename) => new Reply(200, toXlsx(sheets), { 'Content-Type': XLSX_MIME, 'Content-Disposition': `attachment; filename="${filename}"` });
const wantsCsv = (ctx) => ctx.query.format === 'csv';
const wantsXlsx = (ctx) => ctx.query.format === 'xlsx';
// Planilla: CSV o Excel según lo pedido, con el mismo contenido.
const sheetReply = (ctx, { name, title, header, rows }, base) => (wantsXlsx(ctx)
  ? xlsxReply([{ name, title, header, rows }], `${base}.xlsx`)
  : csvReply([header, ...rows], `${base}.csv`));

function findingsReport(ctx) {
  const scope = scopeClause(ctx, 'f.site_id');
  const where = ['f.org_id = ?'];
  const params = [ctx.user.org_id];
  let siteName = 'Todas las obras';
  if (ctx.query.site) { const site = requireSite(ctx, ctx.query.site); where.push('f.site_id = ?'); params.push(site.id); siteName = site.name; }
  const from = isoDate(ctx.query.from, 'La fecha desde', { optional: true });
  const to = isoDate(ctx.query.to, 'La fecha hasta', { optional: true });
  if (from) { where.push("date(f.created_at, 'localtime') >= ?"); params.push(from); }
  if (to) { where.push("date(f.created_at, 'localtime') <= ?"); params.push(to); }
  if (ctx.query.status) { where.push('f.status = ?'); params.push(oneOf(ctx.query.status, STATUSES, 'El estado')); }

  const rows = ctx.db
    .prepare(`SELECT f.id, f.number, f.description, f.area, f.severity, f.status, f.due_on, f.created_at, f.closed_at, f.lat, f.lon, f.gps_accuracy, s.name AS site_name, a.full_name AS assignee_name
              FROM findings f JOIN sites s ON s.id = f.site_id LEFT JOIN users a ON a.id = f.assignee_id
              WHERE ${where.join(' AND ')}${scope.sql} ORDER BY f.number DESC LIMIT 500`)
    .all(...params, ...scope.params)
    .map((r) => decorateFinding(r, ctx.today));

  if (wantsCsv(ctx) || wantsXlsx(ctx)) {
    const gps = ctx.db.prepare('SELECT lat, lon FROM findings WHERE id = ?');
    return sheetReply(ctx, {
      name: 'Hallazgos', title: `Informe de hallazgos · ${siteName}`,
      header: ['N°', 'Obra', 'Descripción', 'Área', 'Criticidad', 'Estado', 'Responsable', 'Detectado', 'Plazo', 'Vencido', 'Cierre', 'Latitud', 'Longitud'],
      rows: rows.map((r) => {
        const p = gps.get(r.id);
        return [r.code, r.site_name, r.description, r.area ?? '', SEVERITY[r.severity], STATUS[r.status], r.assignee_name ?? '', fmtDate(r.created_at), fmtDate(r.due_on), r.overdue ? 'Sí' : 'No', r.closed_at ? fmtDate(r.closed_at) : '', p?.lat ?? '', p?.lon ?? ''];
      }),
    }, 'hallazgos');
  }

  const photosOf = ctx.db.prepare(`SELECT m.file_id, m.taken_at, m.lat, m.lon, u.full_name AS by_name FROM finding_media m
    JOIN files fl ON fl.id = m.file_id LEFT JOIN users u ON u.id = fl.created_by WHERE m.finding_id = ? AND m.kind = 'hallazgo' ORDER BY m.created_at LIMIT 2`);
  const photoMeta = (p) => `${fmtDateTime(p.taken_at)}${p.by_name ? ` · ${p.by_name}` : ''}${p.lat !== null ? ` · GPS ${p.lat}, ${p.lon}` : ''}`;
  // Mapa general: cada pin lleva el número del hallazgo (H-0012 → 12).
  const body = `${gpsOverview(rows.map((r) => ({ lat: r.lat, lon: r.lon, n: r.number })), { label: 'Ubicación de los hallazgos', note: 'Cada pin lleva el N° del hallazgo.' })}
<table><thead><tr><th>N°</th><th>Hallazgo</th><th>Criticidad</th><th>Estado</th><th>Responsable</th><th>Plazo</th></tr></thead><tbody>
${rows.map((r) => `<tr><td>${esc(r.code)}</td><td>${esc(r.description)}<br><small>${esc(r.site_name)}${r.area ? ` · ${esc(r.area)}` : ''}</small><br>${gpsInline({ lat: r.lat, lon: r.lon, accuracy: r.gps_accuracy })}
<div class="photos">${photosOf.all(r.id).map((p) => `<figure><img src="/api/files/${esc(p.file_id)}" alt="Foto del hallazgo ${esc(r.code)}"><figcaption>${esc(photoMeta(p))}</figcaption></figure>`).join('')}</div></td>
<td><span class="pill ${esc(r.severity)}">${SEVERITY[r.severity]}</span></td><td>${STATUS[r.status]}${r.overdue ? ' · <b>vencido</b>' : ''}</td>
<td>${esc(r.assignee_name ?? '—')}</td><td>${fmtDate(r.due_on)}</td></tr>`).join('') || '<tr><td colspan="6">Sin hallazgos en el período.</td></tr>'}</tbody></table>`;
  return htmlReply(reportPage({ org: orgOf(ctx), title: 'Informe de hallazgos', subtitle: `${siteName}${from ? ` · desde ${fmtDate(from)}` : ''}${to ? ` · hasta ${fmtDate(to)}` : ''}`, body, client: clientOf(ctx, ctx.query.site) }));
}

function nominaReport(ctx) {
  const siteId = ctx.query.site ? requireSite(ctx, ctx.query.site).id : null;
  const { workers, types } = {
    workers: listWorkers(ctx.db, ctx.user.org_id, { today: ctx.today, scope: scopeClause(ctx, 'w.site_id'), siteId }),
    types: ctx.db.prepare('SELECT id, name FROM document_types WHERE org_id = ? AND required = 1 ORDER BY rowid').all(ctx.user.org_id),
  };
  if (wantsCsv(ctx) || wantsXlsx(ctx)) {
    return sheetReply(ctx, {
      name: 'Nómina', title: `Nómina de acreditación · vigencia al ${fmtDate(ctx.today)}`,
      header: ['RUT', 'Nombre', 'Cargo', 'Obra', ...types.map((t) => t.name)],
      rows: workers.map((w) => [w.rut_fmt, w.full_name, w.job_title ?? '', w.site_name ?? '', ...w.docs.map((d) => (d.light === 'na' ? '—' : d.expires_on ? `${LIGHT[d.light]} (${fmtDate(d.expires_on)})` : LIGHT[d.light]))]),
    }, 'nomina-acreditacion');
  }
  const body = `<table><thead><tr><th>RUT</th><th>Nombre</th><th>Cargo</th>${types.map((t) => `<th>${esc(t.name)}</th>`).join('')}</tr></thead><tbody>
${workers.map((w) => `<tr><td>${esc(w.rut_fmt)}</td><td>${esc(w.full_name)}</td><td>${esc(w.job_title ?? '')}</td>
${w.docs.map((d) => d.light === 'na' ? '<td>—</td>' : `<td><span class="pill ${d.light}">${LIGHT[d.light]}</span>${d.expires_on ? `<br><small>${fmtDate(d.expires_on)}</small>` : ''}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${types.length + 3}">Sin trabajadores.</td></tr>`}</tbody></table>`;
  return htmlReply(reportPage({ org: orgOf(ctx), title: 'Nómina de acreditación', subtitle: `Vigencia al ${fmtDate(ctx.today)}`, body }));
}

// Charla de 5 minutos o AST/ART con todas las firmas, autorización, GPS y cambios de sector.
function charlaReport(ctx) {
  return htmlReply(charlaDocHtml(ctx, ctx.params.id));
}

// Inspección realizada: checklist con resultados, hallazgos que generó y ubicación GPS.
function inspectionReport(ctx) {
  const scope = scopeClause(ctx, 'i.site_id');
  const i = ctx.db
    .prepare(`SELECT i.*, s.name AS site_name, t.name AS template_name, t.items_json, t.fields_json, u.full_name AS inspector_name FROM inspections i
              JOIN sites s ON s.id = i.site_id JOIN templates t ON t.id = i.template_id JOIN users u ON u.id = i.inspector_id
              WHERE i.id = ? AND i.org_id = ?${scope.sql}`)
    .get(ctx.params.id, ctx.user.org_id, ...scope.params);
  if (!i) throw new HttpError(404, 'La inspección no existe.');
  if (i.status !== 'realizada') throw new HttpError(409, 'La inspección aún no se realiza.');
  // Datos del registro que pide el checklist (patente, kilometraje, resultado…) y la firma de quien lo hizo.
  const extra = JSON.parse(i.extra_json || '{}');
  const extraFields = JSON.parse(i.fields_json || '[]').filter((f) => extra[f.k]);
  const extraHtml = extraFields.filter((f) => f.type !== 'signature').map((f) => `<div><b>${esc(f.label)}</b>${esc(extra[f.k])}</div>`).join('');
  const signature = extraFields.find((f) => f.type === 'signature');
  const items = JSON.parse(i.items_json);
  const byId = new Map(JSON.parse(i.answers_json ?? '[]').map((a) => [a.item_id, a]));
  const findings = new Map(ctx.db.prepare('SELECT id, number FROM findings WHERE inspection_id = ?').all(i.id).map((f) => [f.id, f.number]));
  const RES = { cumple: ['Cumple', 'verde'], no_cumple: ['No cumple', 'critico'], na: ['No aplica', ''] };
  const answered = [...byId.values()];
  const count = (r) => answered.filter((a) => a.result === r).length;
  const body = `<div class="meta"><div><b>Plantilla</b>${esc(i.template_name)}</div><div><b>Obra</b>${esc(i.site_name)}</div><div><b>Fecha y hora</b>${esc(fmtDateTime(i.performed_at))}</div>
<div><b>Inspector</b>${esc(i.inspector_name)}</div><div><b>Resultado</b>${count('cumple')} cumple · ${count('no_cumple')} no cumple · ${count('na')} N/A</div>${extraHtml}</div>
${gpsBlock({ lat: i.lat, lon: i.lon, accuracy: i.gps_accuracy, at: i.gps_at, label: 'Ubicación GPS de la inspección' })}
<table><thead><tr><th>#</th><th>Punto de verificación</th><th>Resultado</th><th>Observación</th></tr></thead><tbody>
${items.map((it, k) => {
    const a = byId.get(it.id);
    const [label, cls] = RES[a?.result] ?? ['—', ''];
    const f = a?.finding_id && findings.has(a.finding_id) ? ` · hallazgo H-${String(findings.get(a.finding_id)).padStart(4, '0')}` : '';
    return `<tr><td>${k + 1}</td><td>${esc(it.text)}</td><td><span class="pill ${cls}">${label}</span></td><td>${esc(a?.note ?? '')}${esc(f)}</td></tr>`;
  }).join('')}</tbody></table>
${signature ? `<div style="margin-top:28px;height:0"><img src="${esc(extra[signature.k])}" alt="" style="height:58px;max-width:45%"></div>` : ''}
<table style="margin-top:${signature ? 26 : 40}px"><tbody><tr><td style="border:0;padding-top:40px;border-top:1px solid #333;width:45%">${signature ? esc(signature.label) : 'Firma inspector'}</td><td style="border:0;width:10%"></td><td style="border:0;padding-top:40px;border-top:1px solid #333;width:45%">Firma responsable del área</td></tr></tbody></table>`;
  return htmlReply(reportPage({ org: orgOf(ctx), title: 'Registro de inspección', subtitle: `${i.template_name} · ${i.site_name}`, body, client: clientOf(ctx, i.site_id) }));
}

// Vista previa de un checklist en blanco con el diseño de Prevenzo (cuando no tiene un Word propio como formato).
function templatePreview(ctx) {
  const t = ctx.db.prepare('SELECT name, items_json FROM templates WHERE id = ? AND org_id = ?').get(ctx.params.id, ctx.user.org_id);
  if (!t) throw new HttpError(404, 'El checklist no existe.');
  const items = JSON.parse(t.items_json);
  const SEV = { critico: 'Crítico', grave: 'Grave', leve: 'Leve' };
  const box = '<span style="display:inline-block;width:12px;height:12px;border:1px solid #333;vertical-align:-2px"></span>';
  const body = `<div class="meta"><div><b>Checklist</b>${esc(t.name)}</div><div><b>Obra</b>&nbsp;</div><div><b>Fecha y hora</b>&nbsp;</div><div><b>Inspector</b>&nbsp;</div></div>
<table><thead><tr><th>#</th><th>Punto de verificación</th><th>Criticidad</th><th>Cumple</th><th>No cumple</th><th>N/A</th><th>Observación</th></tr></thead><tbody>
${items.map((it, k) => `<tr><td>${k + 1}</td><td>${esc(it.text)}</td><td>${esc(SEV[it.severity] ?? '')}</td><td style="text-align:center">${box}</td><td style="text-align:center">${box}</td><td style="text-align:center">${box}</td><td style="min-width:120px"></td></tr>`).join('')}</tbody></table>
<table style="margin-top:40px"><tbody><tr><td style="border:0;padding-top:40px;border-top:1px solid #333;width:45%">Firma inspector</td><td style="border:0;width:10%"></td><td style="border:0;padding-top:40px;border-top:1px solid #333;width:45%">Firma responsable del área</td></tr></tbody></table>`;
  return htmlReply(reportPage({ org: orgOf(ctx), title: 'Registro de inspección', subtitle: `${t.name} · vista previa`, body }));
}

// Formato de entrega de EPP del trabajador: una hoja tipo bitácora, cada entrega con su firma (opcional ?from=&to=).
function eppReport(ctx) {
  const scope = scopeClause(ctx, 'w.site_id');
  const worker = ctx.db.prepare(`SELECT w.*, s.name AS site_name FROM workers w LEFT JOIN sites s ON s.id = w.site_id WHERE w.id = ? AND w.org_id = ?${scope.sql}`).get(ctx.params.workerId, ctx.user.org_id, ...scope.params);
  if (!worker) throw new HttpError(404, 'El trabajador no existe.');
  const day = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v ?? '')) ? v : null);
  const from = day(ctx.query.from); const to = day(ctx.query.to);
  const rows = ctx.db
    .prepare(`SELECT i.name AS item_name, e.quantity, e.talla, e.motivo, e.delivered_on, e.signature_png, u.full_name AS delivered_by_name, e.lat, e.lon, e.gps_accuracy, e.gps_at
              FROM epp_deliveries e JOIN epp_items i ON i.id = e.item_id LEFT JOIN users u ON u.id = e.delivered_by
              WHERE e.worker_id = ?${from ? ' AND e.delivered_on >= ?' : ''}${to ? ' AND e.delivered_on <= ?' : ''} ORDER BY e.delivered_on, e.created_at`)
    .all(worker.id, ...[from, to].filter(Boolean));
  const org = orgOf(ctx);
  const byItem = Object.values(rows.reduce((a, r) => { (a[r.item_name] ??= { name: r.item_name, qty: 0, last: r.delivered_on }).qty += r.quantity; a[r.item_name].last = r.delivered_on; return a; }, {}));
  const last = rows.at(-1);
  const period = from || to ? `${from ? fmtDate(from) : 'inicio'} al ${to ? fmtDate(to) : fmtDate(ctx.today)}` : 'Todas las entregas';
  const body = `<div class="meta"><div><b>Empresa</b>${esc(org.name)}</div><div><b>Trabajador</b>${esc(worker.full_name)}</div><div><b>RUT</b>${esc(formatRut(worker.rut))}</div>
<div><b>Cargo</b>${esc(worker.job_title ?? '—')}</div><div><b>Obra</b>${esc(worker.site_name ?? '—')}</div><div><b>Periodo</b>${esc(period)}</div></div>
<table><thead><tr><th>N°</th><th>Fecha</th><th>Elemento de protección</th><th>Talla</th><th>Cant.</th><th>Motivo</th><th>Entregado por</th><th>Firma del trabajador</th></tr></thead><tbody>
${rows.map((r, i) => `<tr><td>${i + 1}</td><td>${fmtDate(r.delivered_on)}</td><td>${esc(r.item_name)}<br>${gpsInline({ lat: r.lat, lon: r.lon, accuracy: r.gps_accuracy })}</td><td>${esc(r.talla ?? '—')}</td><td>${r.quantity}</td><td>${esc(r.motivo ?? 'Entrega')}</td><td>${esc(r.delivered_by_name ?? '')}</td><td>${r.signature_png ? `<img class="sig" src="${esc(r.signature_png)}" alt="Firma de ${esc(worker.full_name)}">` : '<b style="color:#b42318">Sin firma</b>'}</td></tr>`).join('') || '<tr><td colspan="8">Sin entregas registradas.</td></tr>'}</tbody></table>
${byItem.length ? `<h3>Resumen por elemento</h3><table><thead><tr><th>Elemento</th><th>Total entregado</th><th>Última entrega</th></tr></thead><tbody>${byItem.map((b) => `<tr><td>${esc(b.name)}</td><td>${b.qty}</td><td>${fmtDate(b.last)}</td></tr>`).join('')}</tbody></table>` : ''}
${rows.some((r) => r.lat !== null && r.lat !== undefined) ? gpsOverview(rows.map((r, i) => ({ lat: r.lat, lon: r.lon, n: i + 1 })), { label: 'Ubicación de las entregas (número de fila)' }) : ''}
<p style="font-size:11px;line-height:1.45">Declaro haber recibido sin costo los elementos de protección personal indicados, en buen estado, y haber sido instruido(a) sobre su uso correcto, cuidado y reposición, conforme al artículo 68 de la Ley 16.744 y al artículo 53 del D.S. 594. Me comprometo a usarlos durante toda la jornada y a informar su deterioro o pérdida para su reposición.</p>
<div class="signs"><div><b>Firma del trabajador</b>${last?.signature_png ? `<img class="sig" src="${esc(last.signature_png)}" alt="">` : ''}${esc(worker.full_name)} · ${esc(formatRut(worker.rut))}</div><div><b>Responsable de la entrega</b><br>${esc(last?.delivered_by_name ?? '')}</div></div>`;
  return htmlReply(reportPage({ org, title: 'Formato de entrega de EPP', subtitle: worker.full_name, body }));
}

// Bitácora de trazabilidad de EPP de la empresa (mismos filtros que la búsqueda): PDF, CSV o Excel.
function eppBitacoraReport(ctx) {
  const q = ctx.query;
  const day = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v ?? '')) ? v : null);
  const t = eppTrace(ctx.db, ctx.user.org_id, { q: String(q.q ?? '').slice(0, 80), item: q.item || null, site: q.site || null, from: day(q.from), to: day(q.to), scope: scopeClause(ctx, 'w.site_id'), limit: 5000 });
  const header = ['Fecha', 'Trabajador', 'RUT', 'Cargo', 'Obra', 'Elemento', 'Talla', 'Cantidad', 'Motivo', 'Entregado por', 'Firmado'];
  const data = t.rows.map((r) => [r.delivered_on, r.worker_name, formatRut(r.rut), r.job_title ?? '', r.site_name ?? '', r.item_name, r.talla ?? '', r.quantity, r.motivo ?? '', r.delivered_by_name ?? '', r.signed ? 'Sí' : 'No']);
  if (wantsCsv(ctx) || wantsXlsx(ctx)) return sheetReply(ctx, { name: 'Entregas EPP', title: 'Bitácora de entrega de EPP', header, rows: data }, `bitacora-epp-${ctx.today}`);
  const sigs = new Map(t.rows.length ? ctx.db.prepare(`SELECT id, signature_png FROM epp_deliveries WHERE id IN (${t.rows.map(() => '?').join(',')})`).all(...t.rows.map((r) => r.id)).map((r) => [r.id, r.signature_png]) : []);
  const filters = [q.q ? `Búsqueda: ${q.q}` : '', day(q.from) ? `desde ${fmtDate(q.from)}` : '', day(q.to) ? `hasta ${fmtDate(q.to)}` : ''].filter(Boolean).join(' · ');
  const body = `<div class="meta"><div><b>Entregas</b>${t.totals.deliveries}</div><div><b>Unidades</b>${t.totals.units}</div><div><b>Trabajadores</b>${t.totals.workers}</div><div><b>Sin firma</b>${t.totals.unsigned}</div></div>
${filters ? `<p class="muted">${esc(filters)}</p>` : ''}
<table><thead><tr><th>Fecha</th><th>Trabajador</th><th>Elemento</th><th>Cant.</th><th>Motivo</th><th>Entregó</th><th>Firma</th></tr></thead><tbody>
${t.rows.map((r) => `<tr><td>${fmtDate(r.delivered_on)}</td><td>${esc(r.worker_name)}<br><span class="muted">${esc(formatRut(r.rut))}${r.site_name ? ` · ${esc(r.site_name)}` : ''}</span></td><td>${esc(r.item_name)}${r.talla ? ` · T. ${esc(r.talla)}` : ''}</td><td>${r.quantity}</td><td>${esc(r.motivo ?? '')}</td><td>${esc(r.delivered_by_name ?? '')}</td><td>${sigs.get(r.id) ? `<img class="sig" src="${esc(sigs.get(r.id))}" alt="Firma">` : '<b style="color:#b42318">Sin firma</b>'}</td></tr>`).join('') || '<tr><td colspan="7">Sin entregas para esta búsqueda.</td></tr>'}</tbody></table>`;
  return htmlReply(reportPage({ org: orgOf(ctx), title: 'Bitácora de entrega de EPP', subtitle: filters || 'Todas las entregas', body }));
}

// Ficha completa del trabajador para imprimir o guardar en PDF.
function fichaReport(ctx) {
  const p = workerProfile(ctx.db, ctx.user.org_id, ctx.params.workerId, { today: ctx.today, scope: scopeClause(ctx, 'w.site_id') });
  if (!p) throw new HttpError(404, 'El trabajador no existe.');
  const w = p.worker;
  const tbl = (head, rows, empty) => `<table><thead><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.join('') || `<tr><td colspan="${head.length}">${empty}</td></tr>`}</tbody></table>`;
  const td = (...v) => `<tr>${v.map((x) => `<td>${x}</td>`).join('')}</tr>`;
  const st = p.today;
  const body = `<div class="meta"><div><b>Trabajador</b>${esc(w.full_name)}</div><div><b>RUT</b>${esc(formatRut(w.rut))}</div><div><b>Cargo</b>${esc(w.job_title ?? '—')}</div>
<div><b>Obra</b>${esc(w.site_name ?? '—')}</div><div><b>Estado</b>${w.active ? 'Activo' : 'Inactivo'}</div><div><b>Documentos</b>${st?.docs_ok ? 'Al día' : `Faltan: ${esc((st?.docs_missing ?? []).join(', '))}`}</div></div>
<h3>Datos de emergencia</h3>${(() => { const h = p.health; return tbl(['Grupo sanguíneo', 'Alergias', 'Previsión', 'Derivación (no laboral)'], [td(esc(h.blood_type ?? '—'), esc(h.allergies ?? 'Sin alergias informadas'), esc(h.health_system_label ? `${h.health_system_label}${h.isapre ? ` · ${h.isapre}` : ''}` : '—'), esc(h.derivation.common ?? '—'))], '') + tbl(['Contacto de emergencia', 'Parentesco', 'Teléfono'], h.contacts.map((c) => td(esc(c.name), esc(c.relation || '—'), esc(c.phone))), 'Sin contactos de emergencia.') + `<p class="muted">${esc(h.derivation.work)}${h.medical_notes ? ` · Salud: ${esc(h.medical_notes)}` : ''}</p>`; })()}
<h3>Hoy (${fmtDate(ctx.today)})</h3>${tbl(['Charla del día', 'AST del día', 'Permiso de trabajo'], [td(st?.charla_today ? 'Sí' : 'No', st?.ast_today ? esc(st.ast_today.status) : 'No', st?.permit_active ? `${esc(st.permit_active.code)} · ${esc(st.permit_active.status)}` : 'Sin permiso')], '')}
<h3>Documentos</h3>${tbl(['Documento', 'Emisión', 'Vencimiento', 'Estado'], p.documents.filter((d) => !d.superseded).map((d) => td(esc(d.type_name), d.issued_on ? fmtDate(d.issued_on) : '—', d.expires_on ? fmtDate(d.expires_on) : 'No vence', esc(d.state))), 'Sin documentos cargados.')}
<h3>EPP entregado (${p.totals.epp} entregas${p.totals.epp_unsigned ? `, ${p.totals.epp_unsigned} sin firma` : ', todas firmadas'})</h3>${tbl(['Elemento', 'Total', 'Entregas', 'Última'], p.epp_by_item.map((e) => td(esc(e.item_name), e.total, e.deliveries, fmtDate(e.last))), 'Sin entregas.')}
<h3>Charlas y AST (${p.totals.charlas} charlas, ${p.totals.ast} AST)</h3>${tbl(['Fecha', 'Tipo', 'Tema', 'Obra'], p.charlas.slice(0, 30).map((c) => td(fmtDate(c.performed_at), c.kind === 'ast' ? 'AST' : 'Charla', esc(c.topic), esc(c.site_name ?? ''))), 'Sin registros.')}
<h3>Permisos de trabajo</h3>${tbl(['Permiso', 'Tipo', 'Estado', 'Desde', 'Hasta'], p.permits.slice(0, 30).map((x) => td(esc(x.code), esc(x.type), esc(x.status), fmtDateTime(x.starts_at), fmtDateTime(x.ends_at))), 'Sin permisos.')}
<h3>Accidentes y ausentismo</h3>${tbl(['Fecha', 'Tipo', 'Estado / días'], [...p.accidents.map((a) => td(fmtDate(a.occurred_at), `Accidente de ${esc(a.kind)}`, esc(a.status))), ...p.absences.map((a) => td(fmtDate(a.start_date), `Ausencia: ${esc(a.cause)}`, `${a.days} días`))], 'Sin registros.')}`;
  return htmlReply(reportPage({ org: orgOf(ctx), title: 'Ficha del trabajador', subtitle: w.full_name, body }));
}

function monthlyReport(ctx) {
  const siteId = ctx.query.site ? requireSite(ctx, ctx.query.site).id : null;
  const k = computeKpis(ctx, siteId);
  if (wantsCsv(ctx) || wantsXlsx(ctx)) {
    const rowsK = [
      ['Hallazgos abiertos', k.counts.open], ['Acciones vencidas', k.counts.overdue], ['Vencen en 7 días', k.counts.soon],
      ['Cierres por verificar', k.counts.to_verify], ['Hallazgos cerrados', k.counts.closed],
      ['Cumplimiento de acciones (cerradas a tiempo, %)', k.indicators.compliance_pct ?? 'Sin datos'],
      ['Tiempo medio de cierre (días)', k.indicators.avg_close_days ?? 'Sin datos'],
      ['Inspecciones realizadas del mes', k.program.inspections_done], ['Meta de inspecciones', k.program.inspections_target],
      ['Charlas y AST del mes', k.program.charlas_done], ['Meta de charlas y AST', k.program.charlas_target],
      ['Trabajadores', k.people.workers], ['Trabajadores con documentos por vencer o faltantes', k.people.with_issues],
      ...k.indicators.top_areas.map((a) => [`Hallazgos en ${a.area}`, a.count]),
    ];
    return sheetReply(ctx, { name: 'Indicadores', title: `Informe mensual de gestión · ${k.program.month}`, header: ['Indicador', 'Valor'], rows: rowsK }, `informe-mensual-${k.program.month}`);
  }
  const row = (label, value) => `<tr><td>${esc(label)}</td><td><b>${esc(value)}</b></td></tr>`;
  const pct = (v) => (v === null ? 'Sin datos' : `${v}%`);
  const body = `<table><thead><tr><th>Indicador</th><th>Valor</th></tr></thead><tbody>
${row('Hallazgos abiertos', k.counts.open)}${row('Acciones vencidas', k.counts.overdue)}${row('Vencen en 7 días', k.counts.soon)}${row('Cierres por verificar', k.counts.to_verify)}
${row('Cumplimiento de acciones (cerradas a tiempo)', pct(k.indicators.compliance_pct))}${row('Tiempo medio de cierre (días)', k.indicators.avg_close_days ?? 'Sin datos')}
${row('Inspecciones realizadas del mes', `${k.program.inspections_done} de ${k.program.inspections_target}`)}${row('Charlas y AST del mes', `${k.program.charlas_done} de ${k.program.charlas_target}`)}
${row('Trabajadores con documentos por vencer o faltantes', `${k.people.with_issues} de ${k.people.workers}`)}</tbody></table>
<h3>Áreas con más hallazgos</h3><table><tbody>${k.indicators.top_areas.map((a) => row(a.area, a.count)).join('') || '<tr><td>Sin datos</td></tr>'}</tbody></table>`;
  return htmlReply(reportPage({ org: orgOf(ctx), title: 'Informe mensual de gestión', subtitle: `Mes ${k.program.month}`, body }));
}

// Mapa de riesgo en planilla: hallazgos por zona y mes, para comparar.
function riskReport(ctx) {
  const siteId = ctx.query.site ? requireSite(ctx, ctx.query.site).id : null;
  const months = lastMonths(ctx.today, 6);
  const scope = scopeClause(ctx, 'f.site_id');
  const rows = ctx.db
    .prepare(`SELECT f.area, f.severity, f.status, f.lat, f.lon, f.site_id, (SELECT name FROM sites WHERE id = f.site_id) AS site_name,
              date(f.created_at, 'localtime') AS created_local FROM findings f
              WHERE f.org_id = ? AND date(f.created_at, 'localtime') >= ?${siteId ? ' AND f.site_id = ?' : ''}${scope.sql}`)
    .all(ctx.user.org_id, `${months[0]}-01`, ...(siteId ? [siteId] : []), ...scope.params);
  const zones = buildZones(rows, months);
  return xlsxReply([{
    name: 'Riesgo por zona', title: `Mapa de riesgo · hallazgos por zona y mes (${months[0]} a ${months.at(-1)})`,
    header: ['Zona', 'Obra', ...months, 'Total', 'Abiertos', 'Críticos', 'Puntaje de riesgo', 'Tendencia (mes actual vs anterior)'],
    rows: zones.map((z) => [z.area, z.site_name ?? (siteId ? '' : 'Única obra'), ...months.map((m) => z.by_month[m]), z.count, z.open, z.critical, z.score, z.trend === null ? '' : z.trend < 0 ? `Baja ${-z.trend}` : z.trend > 0 ? `Sube ${z.trend}` : 'Igual']),
  }], 'mapa-de-riesgo.xlsx');
}

const ACC_KIND = { trabajo: 'Accidente del trabajo', trayecto: 'Accidente de trayecto', incidente: 'Incidente sin lesión' };
const ACC_CLASS = { sin_lesion: 'Sin lesión', sin_tiempo_perdido: 'Sin tiempo perdido', con_tiempo_perdido: 'Con tiempo perdido', grave: 'Grave', fatal: 'Fatal' };
const ACC_STATUS = { abierto: 'En investigación', investigado: 'Investigado', cerrado: 'Cerrado' };
const n2 = (v) => (v === null || v === undefined ? '—' : Number(v).toLocaleString('es-CL', { maximumFractionDigits: 2 }));

// Informe de accidentabilidad: índices por mes y listado de eventos del período.
function accidentabilityReport(ctx) {
  const site = ctx.query.site ? requireSite(ctx, ctx.query.site) : null;
  const months = [3, 6, 12, 24].includes(Number(ctx.query.months)) ? Number(ctx.query.months) : 12;
  const ind = indicesData(ctx, { siteId: site?.id ?? null, months });
  const scope = scopeClause(ctx, 'a.site_id');
  const events = ctx.db
    .prepare(`SELECT a.*, s.name AS site_name, w.full_name AS worker_name FROM accidents a JOIN sites s ON s.id = a.site_id
              LEFT JOIN workers w ON w.id = a.worker_id WHERE a.org_id = ? AND date(a.occurred_at, 'localtime') >= ?${site ? ' AND a.site_id = ?' : ''}${scope.sql}
              ORDER BY a.occurred_at`)
    .all(ctx.user.org_id, `${ind.months[0].month}-01`, ...(site ? [site.id] : []), ...scope.params);
  const header = ['Mes', 'Accidentes con tiempo perdido', 'Días perdidos', 'Horas hombre', 'Dotación promedio', 'Índice de frecuencia', 'Índice de gravedad', 'Tasa de accidentabilidad (%)', 'Tasa de siniestralidad'];
  const toRow = (label, m) => [label, m.accidents, m.days, m.hours, m.workers ?? '', m.frequency ?? '', m.severity ?? '', m.accident_rate ?? '', m.loss_rate ?? ''];
  if (wantsXlsx(ctx) || wantsCsv(ctx)) {
    if (wantsCsv(ctx)) return csvReply([header, ...ind.months.map((m) => toRow(m.month, m)), toRow('Período', ind.total)], 'accidentabilidad.csv');
    return xlsxReply([
      { name: 'Índices', title: `Accidentabilidad · ${site?.name ?? 'Todas las obras'}`, header, rows: [...ind.months.map((m) => toRow(m.month, m)), toRow('Período', ind.total)] },
      { name: 'Eventos', header: ['N°', 'Fecha', 'Obra', 'Tipo', 'Clasificación', 'Afectado', 'Área', 'Descripción', 'Días perdidos', 'Días cargo', 'DIAT', 'Estado'],
        rows: events.map((a) => [accidentCode(a.number), fmtDateTime(a.occurred_at), a.site_name, ACC_KIND[a.kind], ACC_CLASS[a.classification], a.worker_name ?? a.injured_name ?? '', a.area ?? '', a.description, a.lost_days, a.charged_days, a.diat_number ?? '', ACC_STATUS[a.status]]) },
    ], 'accidentabilidad.xlsx');
  }
  const t = ind.total;
  const body = `<div class="meta"><div><b>Índice de frecuencia</b>${n2(t.frequency)}</div><div><b>Índice de gravedad</b>${n2(t.severity)}</div>
<div><b>Tasa de accidentabilidad</b>${t.accident_rate === null ? '—' : `${n2(t.accident_rate)}%`}</div><div><b>Tasa de siniestralidad</b>${n2(t.loss_rate)}</div>
<div><b>Días sin accidentes con tiempo perdido</b>${ind.days_without ?? '—'}</div></div>
<table><thead><tr>${['Mes', 'Acc. CTP', 'Días', 'HH', 'Dotación', 'IF', 'IG'].map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>
${ind.months.map((m) => `<tr><td>${esc(m.month)}</td><td>${m.accidents}</td><td>${m.days}</td><td>${m.hours ? n2(m.hours) : 'sin horas'}</td><td>${n2(m.workers)}</td><td>${n2(m.frequency)}</td><td>${n2(m.severity)}</td></tr>`).join('')}
<tr><td><b>Período</b></td><td><b>${t.accidents}</b></td><td><b>${t.days}</b></td><td><b>${n2(t.hours)}</b></td><td><b>${n2(t.workers)}</b></td><td><b>${n2(t.frequency)}</b></td><td><b>${n2(t.severity)}</b></td></tr></tbody></table>
<p class="sub">IF = accidentes del trabajo con tiempo perdido × 1.000.000 / horas hombre. IG = (días perdidos + días cargo) × 1.000.000 / horas hombre. Trayecto e incidentes sin lesión no se incluyen.</p>
<h3>Eventos del período</h3><table><thead><tr><th>N°</th><th>Fecha</th><th>Tipo</th><th>Afectado</th><th>Días</th><th>Estado</th></tr></thead><tbody>
${events.map((a) => `<tr><td>${esc(accidentCode(a.number))}</td><td>${esc(fmtDateTime(a.occurred_at))}</td><td>${esc(ACC_KIND[a.kind])}<br><small>${esc(ACC_CLASS[a.classification])}</small></td><td>${esc(a.worker_name ?? a.injured_name ?? '—')}<br><small>${esc(a.site_name)}</small></td><td>${a.lost_days + a.charged_days}</td><td>${esc(ACC_STATUS[a.status])}</td></tr>`).join('') || '<tr><td colspan="6">Sin eventos en el período.</td></tr>'}</tbody></table>`;
  return htmlReply(reportPage({ org: orgOf(ctx), title: 'Informe de accidentabilidad', subtitle: `${site?.name ?? 'Todas las obras'} · ${ind.months[0].month} a ${ind.months.at(-1).month}`, body, client: clientOf(ctx, site?.id) }));
}

// Informe de investigación de un accidente, con sus acciones correctivas.
function accidentReport(ctx) {
  const scope = scopeClause(ctx, 'a.site_id');
  const a = ctx.db
    .prepare(`SELECT a.*, s.name AS site_name, w.full_name AS worker_name, w.rut AS worker_rut, w.job_title, u.full_name AS reported_by_name
              FROM accidents a JOIN sites s ON s.id = a.site_id LEFT JOIN workers w ON w.id = a.worker_id JOIN users u ON u.id = a.reported_by
              WHERE a.id = ? AND a.org_id = ?${scope.sql}`)
    .get(ctx.params.id, ctx.user.org_id, ...scope.params);
  if (!a) throw new HttpError(404, 'El accidente no existe.');
  const actions = ctx.db
    .prepare('SELECT f.*, u.full_name AS assignee_name FROM findings f LEFT JOIN users u ON u.id = f.assignee_id WHERE f.accident_id = ? ORDER BY f.number')
    .all(a.id).map((f) => decorateFinding(f, ctx.today));
  const body = `<div class="meta"><div><b>N°</b>${esc(accidentCode(a.number))}</div><div><b>Tipo</b>${esc(ACC_KIND[a.kind])}</div><div><b>Clasificación</b>${esc(ACC_CLASS[a.classification])}</div>
<div><b>Fecha y hora</b>${esc(fmtDateTime(a.occurred_at))}</div><div><b>Obra</b>${esc(a.site_name)}${a.area ? ` · ${esc(a.area)}` : ''}</div><div><b>Estado</b>${esc(ACC_STATUS[a.status])}</div>
<div><b>Afectado</b>${esc(a.worker_name ?? a.injured_name ?? '—')}${a.worker_rut ? ` · ${esc(formatRut(a.worker_rut))}` : ''}</div><div><b>Cargo</b>${esc(a.job_title ?? '—')}</div>
<div><b>Lesión</b>${esc([a.injury, a.body_part].filter(Boolean).join(' · ') || '—')}</div><div><b>Días perdidos / cargo</b>${a.lost_days} / ${a.charged_days}</div><div><b>N° DIAT</b>${esc(a.diat_number ?? '—')}</div>
<div><b>Registró</b>${esc(a.reported_by_name)}</div></div>
<h3>Ubicación</h3>${gpsBlock({ lat: a.lat, lon: a.lon, accuracy: a.gps_accuracy, at: a.gps_at, label: 'GPS al registrar el evento' })}
<h3>Descripción de los hechos</h3><p>${esc(a.description)}</p>
<h3>Causas inmediatas</h3><p>${esc(a.immediate_causes ?? 'Sin registrar.')}</p>
<h3>Causas básicas</h3><p>${esc(a.root_causes ?? 'Sin registrar.')}</p>
<h3>Acciones correctivas</h3><table><thead><tr><th>N°</th><th>Acción</th><th>Responsable</th><th>Plazo</th><th>Estado</th></tr></thead><tbody>
${actions.map((f) => `<tr><td>${esc(f.code)}</td><td>${esc(f.description)}</td><td>${esc(f.assignee_name ?? '—')}</td><td>${fmtDate(f.due_on)}</td><td>${STATUS[f.status]}${f.overdue ? ' · <b>vencida</b>' : ''}</td></tr>`).join('') || '<tr><td colspan="5">Sin acciones.</td></tr>'}</tbody></table>
<table style="margin-top:40px"><tbody><tr><td style="border:0;padding-top:40px;border-top:1px solid #333;width:45%">Firma investigador</td><td style="border:0;width:10%"></td><td style="border:0;padding-top:40px;border-top:1px solid #333;width:45%">Firma jefatura</td></tr></tbody></table>`;
  return htmlReply(reportPage({ org: orgOf(ctx), title: 'Informe de investigación de accidente', subtitle: `${accidentCode(a.number)} · ${a.site_name}`, body, client: clientOf(ctx, a.site_id) }));
}

// Matriz IPER imprimible y en Excel.
function iperReport(ctx) {
  const site = ctx.query.site ? requireSite(ctx, ctx.query.site) : null;
  const rows = listIper(ctx, site?.id ?? null);
  const ctrl = (r) => r.controls.map((c) => `${CONTROL_TYPES[c.type]}: ${c.text}`).join('\n');
  if (wantsXlsx(ctx)) {
    return xlsxReply([{
      name: 'Matriz IPER', title: `Matriz IPER · ${site?.name ?? 'Todas las obras'}`,
      header: ['Obra', 'Proceso', 'Actividad / tarea', 'Rutinaria', 'Peligro', 'Riesgo', 'P', 'C', 'Magnitud', 'Nivel', 'Medidas de control', 'Responsable', 'Plazo', 'P residual', 'C residual', 'Nivel residual'],
      rows: rows.map((r) => [r.site_name, r.process, r.activity, r.routine ? 'Sí' : 'No', r.hazard, r.risk, r.probability, r.consequence, r.value, LEVEL_LABEL[r.level],
        ctrl(r), r.responsible_name ?? '', r.due_on ? fmtDate(r.due_on) : '', r.residual_probability ?? '', r.residual_consequence ?? '', r.residual_level ? LEVEL_LABEL[r.residual_level] : '']),
    }], 'matriz-iper.xlsx');
  }
  const pill = (l) => `<span class="pill ${{ tolerable: 'verde', moderado: 'amarillo', importante: 'grave', intolerable: 'critico' }[l]}">${LEVEL_LABEL[l]}</span>`;
  const body = `<p class="sub">Método probabilidad × consecuencia (1-2-4). Probabilidad: ${Object.entries(PROBABILITY).map(([k, v]) => `${k} ${v}`).join(', ')}. Consecuencia: ${Object.entries(CONSEQUENCE).map(([k, v]) => `${k} ${v}`).join(', ')}. Magnitud 1-2 tolerable, 4 moderado, 8 importante, 16 intolerable.</p>
<table><thead><tr><th>Proceso / actividad</th><th>Peligro</th><th>Riesgo</th><th>P×C</th><th>Nivel</th><th>Medidas de control</th><th>Responsable / plazo</th><th>Residual</th></tr></thead><tbody>
${rows.map((r) => `<tr><td><b>${esc(r.process)}</b><br>${esc(r.activity)}${site ? '' : `<br><small>${esc(r.site_name)}</small>`}${r.routine ? '' : '<br><small>No rutinaria</small>'}</td><td>${esc(r.hazard)}</td><td>${esc(r.risk)}</td>
<td>${r.probability}×${r.consequence}=${r.value}</td><td>${pill(r.level)}</td><td>${r.controls.map((c) => `<b>${esc(CONTROL_TYPES[c.type])}:</b> ${esc(c.text)}`).join('<br>') || '—'}</td>
<td>${esc(r.responsible_name ?? '—')}${r.due_on ? `<br><small>${fmtDate(r.due_on)}</small>` : ''}</td><td>${r.residual_level ? `${r.residual_value} ${pill(r.residual_level)}` : '—'}</td></tr>`).join('') || '<tr><td colspan="8">La matriz está vacía.</td></tr>'}</tbody></table>`;
  return htmlReply(reportPage({ org: orgOf(ctx), title: 'Matriz de identificación de peligros y evaluación de riesgos (IPER)', subtitle: site?.name ?? 'Todas las obras', body, client: clientOf(ctx, site?.id) }));
}

// Permiso de trabajo para imprimir y dejar en el frente de trabajo (requisitos, checklists, firmas, GPS y cambios de sector).
function permitReport(ctx) {
  return htmlReply(permitDocHtml(ctx, ctx.params.id));
}

export default function register(router) {
  router.add('GET', '/api/reports/permiso/:id', { module: 'permisos', perm: 'permits.read' }, permitReport);
  router.add('GET', '/api/reports/iper', { module: 'iper', perm: 'iper.read' }, iperReport);
  router.add('GET', '/api/reports/accidentabilidad', { module: 'accidentes', perm: 'accidents.read' }, accidentabilityReport);
  router.add('GET', '/api/reports/accidente/:id', { module: 'accidentes', perm: 'accidents.read' }, accidentReport);
  router.add('GET', '/api/reports/riesgo', { module: 'mapa', perm: 'reports.read' }, riskReport);
  router.add('GET', '/api/reports/findings', { perm: 'reports.read' }, findingsReport);
  router.add('GET', '/api/reports/nomina', { perm: 'reports.read' }, nominaReport);
  router.add('GET', '/api/reports/mensual', { perm: 'reports.read' }, monthlyReport);
  // La misma vista sirve para charlas y AST (/charla/:id sigue funcionando para AST: hay enlaces que lo usan).
  router.add('GET', '/api/reports/charla/:id', { perm: 'charlas.read' }, charlaReport);
  router.add('GET', '/api/reports/ast/:id', { perm: 'charlas.read' }, charlaReport);
  router.add('GET', '/api/reports/epp/:workerId', { perm: 'people.read' }, eppReport);
  router.add('GET', '/api/reports/epp-bitacora', { perm: 'people.read' }, eppBitacoraReport);
  router.add('GET', '/api/reports/ficha/:workerId', { perm: 'people.read' }, fichaReport);
  router.add('GET', '/api/reports/inspeccion/:id', { perm: 'inspections.read' }, inspectionReport);
  router.add('GET', '/api/reports/plantilla/:id', { perm: 'config.write' }, templatePreview);
}

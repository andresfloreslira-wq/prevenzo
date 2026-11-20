// Plan Asesor: cada obra es un cliente del prevencionista. Resumen por cliente (semáforo),
// bitácora de visitas e informe mensual de gestión para enviar al cliente.
import { esc, fmtDate } from './report-html.js';
import { getSettings } from './queries.js';
import { LOST_TIME } from './accidents.js';
import { gpsInline, gpsOverview, hasGps } from './gps-block.js';

const MES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
export const monthLabel = (ym) => `${MES[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;
export function monthRange(ym) {
  const [y, m] = ym.split('-').map(Number);
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
  return { from: `${ym}-01`, to: `${next}-01` }; // [from, to)
}
export const prevMonth = (today) => { const [y, m] = today.split('-').map(Number); return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`; };

// Métricas de un cliente (obra) en un mes.
export function clientMetrics(db, orgId, siteId, ym, today) {
  const { from, to } = monthRange(ym);
  const one = (sql, ...p) => db.prepare(sql).get(...p);
  const s = getSettings(db, orgId);
  const charlas = one('SELECT COUNT(*) AS n, COALESCE(SUM((SELECT COUNT(*) FROM charla_attendees a WHERE a.charla_id = c.id)), 0) AS people FROM charlas c WHERE c.org_id = ? AND c.site_id = ? AND c.performed_at >= ? AND c.performed_at < ?', orgId, siteId, from, to);
  const insp = one("SELECT COUNT(*) AS n FROM inspections WHERE org_id = ? AND site_id = ? AND performed_at >= ? AND performed_at < ?", orgId, siteId, from, to);
  const fNew = one('SELECT COUNT(*) AS n, SUM(severity = \'critico\') AS crit FROM findings WHERE org_id = ? AND site_id = ? AND created_at >= ? AND created_at < ?', orgId, siteId, from, to);
  const fClosed = one('SELECT COUNT(*) AS n FROM findings WHERE org_id = ? AND site_id = ? AND closed_at >= ? AND closed_at < ?', orgId, siteId, from, to);
  const fOpen = one("SELECT COUNT(*) AS n, SUM(due_on < ?) AS overdue, SUM(severity = 'critico') AS crit FROM findings WHERE org_id = ? AND site_id = ? AND status <> 'cerrado'", today, orgId, siteId);
  const workers = one('SELECT COUNT(*) AS n FROM workers WHERE org_id = ? AND site_id = ? AND active = 1', orgId, siteId);
  const docs = one(`SELECT SUM(d.expires_on < ?) AS expired, SUM(d.expires_on >= ? AND d.expires_on < date(?, '+30 day')) AS soon
    FROM worker_documents d JOIN workers w ON w.id = d.worker_id WHERE d.org_id = ? AND w.site_id = ? AND w.active = 1 AND d.superseded = 0 AND d.expires_on IS NOT NULL`, today, today, today, orgId, siteId);
  const acc = db.prepare('SELECT kind, classification, lost_days FROM accidents WHERE org_id = ? AND site_id = ? AND occurred_at >= ? AND occurred_at < ?').all(orgId, siteId, from, to);
  const visits = one('SELECT COUNT(*) AS n, COALESCE(SUM(hours), 0) AS hours, MAX(visit_date) AS last FROM advisor_visits WHERE org_id = ? AND site_id = ? AND visit_date >= ? AND visit_date < ?', orgId, siteId, from, to);
  const lastVisit = one('SELECT MAX(visit_date) AS d FROM advisor_visits WHERE org_id = ? AND site_id = ?', orgId, siteId).d;
  const m = {
    month: ym, charlas: charlas.n, charla_people: charlas.people, charla_target: s.target_charlas, inspections: insp.n, insp_target: s.target_inspections,
    findings_new: fNew.n, findings_new_crit: fNew.crit ?? 0, findings_closed: fClosed.n, findings_open: fOpen.n, findings_overdue: fOpen.overdue ?? 0, findings_open_crit: fOpen.crit ?? 0,
    workers: workers.n, docs_expired: docs.expired ?? 0, docs_soon: docs.soon ?? 0,
    accidents: acc.filter((a) => a.kind !== 'incidente').length, lost_time: acc.filter((a) => a.kind === 'trabajo' && LOST_TIME.has(a.classification)).length, incidents: acc.filter((a) => a.kind === 'incidente').length, lost_days: acc.reduce((t, a) => t + (a.lost_days ?? 0), 0),
    visits: visits.n, hours: Math.round(visits.hours * 10) / 10, last_visit: lastVisit,
  };
  // Semáforo: rojo si hay hallazgos críticos vencidos, documentos vencidos o accidentes con tiempo perdido; amarillo si va bajo la meta.
  const issues = [];
  if (m.findings_overdue) issues.push(`${m.findings_overdue} hallazgo(s) vencido(s)`);
  if (m.docs_expired) issues.push(`${m.docs_expired} documento(s) vencido(s)`);
  if (m.lost_time) issues.push(`${m.lost_time} accidente(s) con tiempo perdido`);
  const behind = [];
  if (m.charla_target && m.charlas < m.charla_target) behind.push(`charlas ${m.charlas}/${m.charla_target}`);
  if (m.insp_target && m.inspections < m.insp_target) behind.push(`inspecciones ${m.inspections}/${m.insp_target}`);
  if (m.docs_soon) behind.push(`${m.docs_soon} documento(s) por vencer`);
  if (!lastVisit || (Date.parse(today) - Date.parse(lastVisit)) / 86400000 > 30) behind.push(lastVisit ? 'más de 30 días sin visita' : 'sin visitas registradas');
  m.light = issues.length || m.findings_open_crit ? 'crit' : behind.length ? 'warn' : 'ok';
  m.issues = issues; m.behind = behind;
  return m;
}

export function clientList(db, orgId, today) {
  const ym = today.slice(0, 7);
  return db.prepare('SELECT id, name, client_name, address, contact_name, contact_email, report_auto, logo_data IS NOT NULL AS has_logo FROM sites WHERE org_id = ? AND active = 1 ORDER BY name').all(orgId)
    .map((s) => ({ ...s, has_logo: Boolean(s.has_logo), report_auto: Boolean(s.report_auto), metrics: clientMetrics(db, orgId, s.id, ym, today) }));
}

// Informe mensual de gestión para el cliente (HTML imprimible / correo).
export function monthlyReportHtml(db, orgId, siteId, ym, today, { forEmail = false } = {}) {
  const org = db.prepare('SELECT name, rut, logo_data FROM organizations WHERE id = ?').get(orgId);
  const site = db.prepare('SELECT * FROM sites WHERE id = ? AND org_id = ?').get(siteId, orgId);
  if (!site) return null;
  const m = clientMetrics(db, orgId, siteId, ym, ym < today.slice(0, 7) ? monthRange(ym).to : today);
  const { from, to } = monthRange(ym);
  const visits = db.prepare('SELECT v.*, u.full_name AS advisor FROM advisor_visits v LEFT JOIN users u ON u.id = v.created_by WHERE v.org_id = ? AND v.site_id = ? AND v.visit_date >= ? AND v.visit_date < ? ORDER BY v.visit_date').all(orgId, siteId, from, to);
  const charlas = db.prepare('SELECT c.performed_at, c.topic, c.kind, (SELECT COUNT(*) FROM charla_attendees a WHERE a.charla_id = c.id) AS n FROM charlas c WHERE c.org_id = ? AND c.site_id = ? AND c.performed_at >= ? AND c.performed_at < ? ORDER BY c.performed_at').all(orgId, siteId, from, to);
  const open = db.prepare("SELECT number, description, severity, due_on, status FROM findings WHERE org_id = ? AND site_id = ? AND status <> 'cerrado' ORDER BY due_on LIMIT 40").all(orgId, siteId);
  const docs = db.prepare(`SELECT w.full_name, t.name AS type, d.expires_on FROM worker_documents d JOIN workers w ON w.id = d.worker_id JOIN document_types t ON t.id = d.type_id
    WHERE d.org_id = ? AND w.site_id = ? AND w.active = 1 AND d.superseded = 0 AND d.expires_on IS NOT NULL AND d.expires_on < date(?, '+30 day') ORDER BY d.expires_on LIMIT 40`).all(orgId, siteId, today);
  const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : '—');
  const LIGHT = { ok: ['#dcefdf', '#1f5a2b', 'En orden'], warn: ['#fbe9c8', '#7a4700', 'Requiere atención'], crit: ['#f8dedb', '#8f1d17', 'Prioridad alta'] }[m.light];
  const kpi = (v, l) => `<div style="border:1px solid #d5dbd8;border-radius:6px;padding:8px 10px"><b style="display:block;font-size:22px;color:#1c5a4c">${v}</b><span style="font-size:11px;color:#5b6b66">${l}</span></div>`;
  const table = (head, rows, empty) => rows.length ? `<table><thead><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table>` : `<p style="color:#5b6b66">${empty}</p>`;
  const SEV = { critico: 'Crítico', grave: 'Grave', leve: 'Leve' };
  const body = `
  <div style="background:${LIGHT[0]};color:${LIGHT[1]};padding:10px 12px;border-radius:6px;margin-bottom:12px"><b>Estado del mes: ${LIGHT[2]}.</b> ${[...m.issues, ...m.behind].map(esc).join(' · ') || 'Sin observaciones.'}</div>
  <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:8px;margin-bottom:14px">
    ${kpi(m.visits, `visitas · ${m.hours} h`)}${kpi(`${m.charlas}${m.charla_target ? `/${m.charla_target}` : ''}`, `charlas (${pct(m.charlas, m.charla_target)}) · ${m.charla_people} asistentes`)}
    ${kpi(`${m.inspections}${m.insp_target ? `/${m.insp_target}` : ''}`, `inspecciones (${pct(m.inspections, m.insp_target)})`)}
    ${kpi(`${m.findings_closed}/${m.findings_new}`, 'hallazgos cerrados / nuevos')}${kpi(m.findings_open, `abiertos · ${m.findings_overdue} vencidos`)}
    ${kpi(m.lost_time, `accidentes con tiempo perdido · ${m.incidents} incidentes`)}${kpi(m.docs_expired, `documentos vencidos · ${m.docs_soon} por vencer`)}
  </div>
  <h2 style="font-size:15px">Visitas en terreno</h2>
  ${forEmail ? '' : gpsOverview(visits.map((v, i) => ({ lat: v.lat, lon: v.lon, n: i + 1 })), { label: 'Ubicación de las visitas del mes' })}
  ${table(['#', 'Fecha', 'Horas', 'Actividades', 'Observaciones', 'Recibió'], visits.map((v, i) => `<tr><td>${i + 1}</td><td>${esc(fmtDate(v.visit_date))}</td><td>${v.hours ?? ''}</td><td>${esc(v.activities)}${hasGps(v) || !forEmail ? `<br>${gpsInline({ lat: v.lat, lon: v.lon, accuracy: v.gps_accuracy }, { email: forEmail })}` : ''}</td><td>${esc(v.observations ?? '')}</td><td>${esc(v.contact_name ?? '')}${v.contact_signature && !forEmail ? `<br><img class="sig" src="${esc(v.contact_signature)}" alt="Firma">` : ''}</td></tr>`), 'Sin visitas registradas en el mes.')}
  <h2 style="font-size:15px">Charlas y capacitaciones</h2>
  ${table(['Fecha', 'Tema', 'Asistentes'], charlas.map((c) => `<tr><td>${esc(fmtDate(c.performed_at))}</td><td>${esc(c.topic)}</td><td>${c.n}</td></tr>`), 'Sin charlas en el mes.')}
  <h2 style="font-size:15px">Hallazgos abiertos</h2>
  ${table(['N°', 'Descripción', 'Severidad', 'Plazo'], open.map((f) => `<tr><td>${f.number}</td><td>${esc(f.description)}</td><td>${SEV[f.severity] ?? f.severity}</td><td${f.due_on && f.due_on < today ? ' style="color:#8f1d17;font-weight:600"' : ''}>${esc(fmtDate(f.due_on))}</td></tr>`), 'No hay hallazgos abiertos. ✔')}
  <h2 style="font-size:15px">Documentos de trabajadores vencidos o por vencer</h2>
  ${table(['Trabajador', 'Documento', 'Vence'], docs.map((d) => `<tr><td>${esc(d.full_name)}</td><td>${esc(d.type)}</td><td${d.expires_on < today ? ' style="color:#8f1d17;font-weight:600"' : ''}>${esc(fmtDate(d.expires_on))}</td></tr>`), 'Todos los documentos están vigentes. ✔')}
  <p style="color:#5b6b66;font-size:11px;margin-top:16px">Informe de gestión preventiva preparado por ${esc(org.name)} para ${esc(site.client_name || site.name)}. Datos registrados en Prevenzo.</p>`;
  return { org, site, metrics: m, body, title: `Informe de gestión · ${monthLabel(ym)}`, subtitle: site.client_name ? `${site.client_name} · ${site.name}` : site.name };
}

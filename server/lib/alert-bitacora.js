// Bitácora del trabajador afectado por una emergencia: foto (al momento de la alerta) de si tenía
// charla de 5 minutos y AST del día, EPP entregado y vigente, documentos al día, inducción y permiso de
// trabajo. Si falta algo, queda en la línea de tiempo y se avisa a prevención para que lo revise.
import { appUrl, queueMail } from './accounts.js';
import { healthLine, workerHealth } from './worker-health.js';
import { diffDays, localDate } from './rules.js';
import { listWorkers } from './people.js';
import { formatRut } from './rut.js';
import { addEvent, alertLink, alertOutbox, alertReportUrl, bitacoraText, createAlert, loadInfo, loadPush } from './alerts.js';
import { typeShort } from '../../web/js/alert-guide.js';

// Otro módulo (AST) puede exponer workerDayStatus(db, orgId, workerId, dateISO); si existe, se prefiere.
let astModule;
async function astStatus(db, orgId, workerId, date) {
  if (astModule === undefined) {
    try { astModule = await import('./ast.js'); } catch { astModule = null; }
  }
  if (typeof astModule?.workerDayStatus !== 'function') return null;
  try { return (await astModule.workerDayStatus(db, orgId, workerId, date)) ?? null; } catch { return null; }
}

const NEGATIVE = /^(sin|no|pend|falt|missing|none|rechaz|borrador|vencid|anulad|incomplet)/i;
const dmy = (iso) => (iso ? `${iso.slice(8, 10)}-${iso.slice(5, 7)}-${iso.slice(0, 4)}` : '');
const hm = (iso) => new Date(iso).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Santiago' });
const docName = (d) => (typeof d === 'string' ? d : d?.name ?? d?.label ?? String(d));

function charlaOf(db, orgId, workerId, kind, date) {
  return db.prepare(`SELECT c.id, c.topic, c.performed_at FROM charlas c JOIN charla_attendees a ON a.charla_id = c.id
    WHERE c.org_id = ? AND a.worker_id = ? AND c.kind = ? AND date(c.performed_at, 'localtime') = ? ORDER BY c.performed_at LIMIT 1`).get(orgId, workerId, kind, date) ?? null;
}

function eppOf(db, orgId, workerId, date) {
  let rows;
  try {
    rows = db.prepare(`SELECT i.name, i.life_days, MAX(d.delivered_on) AS last FROM epp_deliveries d JOIN epp_items i ON i.id = d.item_id
      WHERE d.org_id = ? AND d.worker_id = ? AND d.delivered_on <= ? GROUP BY d.item_id ORDER BY i.name`).all(orgId, workerId, date);
  } catch {
    rows = db.prepare(`SELECT i.name, NULL AS life_days, MAX(d.delivered_on) AS last FROM epp_deliveries d JOIN epp_items i ON i.id = d.item_id
      WHERE d.org_id = ? AND d.worker_id = ? AND d.delivered_on <= ? GROUP BY d.item_id ORDER BY i.name`).all(orgId, workerId, date);
  }
  const refs = rows.length ? [{ kind: 'epp', id: workerId, label: 'Registro de entregas de EPP' }] : [];
  if (!rows.length) return { status: 'falta', detail: 'Sin entregas de EPP registradas', short: 'sin entregas de EPP registradas', refs };
  const expired = rows.filter((r) => r.life_days > 0 && diffDays(r.last, date) + r.life_days < 0);
  if (expired.length) {
    const names = expired.map((r) => `${r.name} (entregado ${dmy(r.last)}, vida útil ${r.life_days} días)`);
    return { status: 'falta', detail: `EPP con vida útil vencida: ${names.join(', ')}`, short: `EPP vencido: ${expired.map((r) => r.name).join(', ')}`, refs };
  }
  const last = rows.reduce((m, r) => (r.last > m ? r.last : m), rows[0].last);
  return { status: 'ok', detail: `${rows.map((r) => r.name).join(', ')} · última entrega ${dmy(last)}`, refs };
}

// Permiso de trabajo: obligatorio. Sin permiso vigente a la hora del evento es una falta.
function permitOf(db, orgId, workerId, date, at) {
  const rows = db.prepare(`SELECT p.id, p.number, p.type, p.status, p.starts_at, p.ends_at FROM permits p JOIN permit_workers pw ON pw.permit_id = p.id
    WHERE p.org_id = ? AND pw.worker_id = ? AND date(p.starts_at, 'localtime') <= ? AND date(p.ends_at, 'localtime') >= ? ORDER BY p.starts_at`).all(orgId, workerId, date, date);
  const code = (p) => `PT-${String(p.number).padStart(4, '0')}`;
  const ref = (p) => [{ kind: 'permiso', id: p.id, label: `Permiso ${code(p)}` }];
  const valid = rows.find((p) => p.status === 'aprobado' && p.starts_at <= at && p.ends_at >= at);
  if (valid) return { status: 'ok', detail: `Permiso ${code(valid)} (${valid.type}) aprobado y vigente a la hora del evento (${hm(valid.starts_at)}–${hm(valid.ends_at)})`, refs: ref(valid) };
  if (rows.length) {
    const p = rows[rows.length - 1];
    return { status: 'falta', detail: `Permiso ${code(p)} (${p.type}) no vigente a la hora del evento: ${p.status}${p.status === 'aprobado' ? `, válido ${hm(p.starts_at)}–${hm(p.ends_at)}` : ''}`, short: `permiso de trabajo ${code(p)} no vigente`, refs: ref(p) };
  }
  return { status: 'falta', detail: 'Sin permiso de trabajo vigente a la hora del evento', short: 'no tenía permiso de trabajo vigente', refs: [] };
}

// Foto del cumplimiento del trabajador al momento del evento. null si el trabajador no existe.
// Exigidos para salir a trabajar (cada uno que falte es una falta y se avisa a prevención): AST del día,
// EPP entregado y vigente, documentos obligatorios al día y permiso de trabajo vigente.
// Informativos (no son falta): charla de 5 minutos e inducción.
export async function workerBitacora(db, orgId, workerId, atISO) {
  if (!workerId) return null;
  const w = db.prepare(`SELECT w.id, w.rut, w.full_name, w.job_title, w.site_id, w.active, s.name AS site_name,
    w.emergency_contacts, w.blood_type, w.allergies, w.health_system, w.isapre, w.medical_notes, w.emergency_center
    FROM workers w LEFT JOIN sites s ON s.id = w.site_id WHERE w.id = ? AND w.org_id = ?`).get(workerId, orgId);
  if (!w) return null;
  const at = atISO ?? new Date().toISOString();
  const date = localDate(at);
  const ext = await astStatus(db, orgId, workerId, date);
  const items = [];

  // AST del día (vigente o autorizada).
  const ast = charlaOf(db, orgId, workerId, 'ast', date);
  let astOk = Boolean(ast);
  let astShort = 'no tenía AST del día';
  let astDetail = ast ? `"${ast.topic}" a las ${hm(ast.performed_at)}` : 'No firmó un AST hoy';
  let astId = ast?.id ?? null;
  if (ext && ext.ast_today !== undefined) {
    // Módulo AST: { id, status, ok, topic } o null si no firmó una AST ese día.
    const a = ext.ast_today;
    const st = a && typeof a === 'object' ? a.status : a;
    const stLabel = (typeof st === 'string' && (astModule?.AST_STATUS?.[st] ?? st.replace(/_/g, ' '))) || '';
    astOk = a && typeof a === 'object' && typeof a.ok === 'boolean' ? a.ok : typeof st === 'boolean' ? st : Boolean(st) && !NEGATIVE.test(String(st));
    const topic = (a && typeof a === 'object' && a.topic) || ast?.topic;
    if (a && typeof a === 'object' && a.id) astId = a.id;
    if (!a) astId = null;
    astDetail = !a ? 'No firmó un AST hoy'
      : astOk ? `${topic ? `"${topic}"` : 'AST'}${stLabel ? ` · ${stLabel}` : ''}${ast ? ` · ${hm(ast.performed_at)}` : ''}`
        : `${topic ? `"${topic}"` : 'AST'} no válida para trabajar: ${stLabel || 'sin estado'}`;
    if (a && !astOk) astShort = `tenía el AST del día ${stLabel ? `"${stLabel.toLowerCase()}"` : 'sin validar'}`;
  }
  items.push({ key: 'ast', label: 'AST del día', required: true, status: astOk ? 'ok' : 'falta', detail: astDetail, short: astShort, refs: astId ? [{ kind: 'ast', id: astId, label: 'AST' }] : [] });

  // EPP entregado y dentro de su vida útil.
  items.push({ key: 'epp', label: 'EPP entregado', required: true, ...eppOf(db, orgId, workerId, date) });

  // Documentos obligatorios (mismo semáforo que la pantalla Personas); la inducción va aparte, como información.
  const own = listWorkers(db, orgId, { today: date, q: w.rut, includeInactive: true }).find((x) => x.id === w.id);
  const docs = own?.docs ?? [];
  const isInduction = (d) => /inducci/i.test(d.name);
  const induction = docs.filter(isInduction);
  const rest = docs.filter((d) => !isInduction(d));
  const label = (d) => `${d.name} (${d.doc_id ? `vencido${d.expires_on ? ` ${dmy(d.expires_on)}` : ''}` : 'falta'})`;
  const fileRefs = (list) => list.filter((d) => d.file_id).map((d) => ({ kind: 'file', id: d.file_id, label: d.name }));
  let bad = rest.filter((d) => d.light === 'rojo').map(label);
  if (ext && ext.docs_ok !== undefined) {
    // Se respeta la lista del módulo AST; el detalle (falta o vencido y la fecha) sale de la ficha.
    const byName = new Map(rest.map((d) => [d.name, label(d)]));
    const extMissing = (Array.isArray(ext.docs_missing) ? ext.docs_missing : []).map(docName).filter((n) => !/inducci/i.test(n)).map((n) => byName.get(n) ?? n);
    const onlyInduction = !ext.docs_ok && !extMissing.length && induction.some((d) => d.light === 'rojo');
    bad = ext.docs_ok || onlyInduction ? [] : (extMissing.length ? extMissing : bad.length ? bad : ['revisar documentación']);
  }
  const soon = rest.filter((d) => d.light === 'amarillo').map((d) => `${d.name} vence ${dmy(d.expires_on)}`);
  const docList = rest.map((d) => ({ type_id: d.type_id, name: d.name, doc_id: d.doc_id, file_id: d.file_id, expires_on: d.expires_on, light: d.light }));
  items.push(bad.length
    ? { key: 'docs', label: 'Documentos obligatorios al día', required: true, status: 'falta', detail: `Vencidos o faltantes: ${bad.join(', ')}`, short: `documentos vencidos o faltantes: ${bad.join(', ')}`, refs: fileRefs(rest), docs: docList }
    : { key: 'docs', label: 'Documentos obligatorios al día', required: true, status: soon.length ? 'aviso' : 'ok', detail: rest.length ? (soon.length ? `Al día; por vencer: ${soon.join(', ')}` : `${rest.length} documento(s) obligatorio(s) vigentes`) : 'La empresa no tiene documentos obligatorios configurados', refs: fileRefs(rest), docs: docList });

  // Permiso de trabajo vigente a la hora del evento.
  const permit = permitOf(db, orgId, workerId, date, at);
  const pa = ext?.permit_active;
  if (permit.status !== 'ok' && (pa === true || (pa && typeof pa === 'object' && pa.status === 'vigente'))) {
    permit.status = 'ok'; permit.detail = `Permiso ${pa.code ?? ''}${pa.type ? ` (${pa.type})` : ''} vigente`.replace(/\s+/g, ' ');
    if (pa.id) permit.refs = [{ kind: 'permiso', id: pa.id, label: `Permiso ${pa.code ?? ''}`.trim() }];
    delete permit.short;
  }
  items.push({ key: 'permiso', label: 'Permiso de trabajo vigente', required: true, ...permit });

  // Información (no son falta): charla de 5 minutos e inducción.
  const charla = charlaOf(db, orgId, workerId, 'charla5', date);
  const charlaOk = ext && ext.charla_today !== undefined ? Boolean(ext.charla_today) : Boolean(charla);
  const charlaId = ext?.charla?.id ?? charla?.id ?? null;
  items.push({
    key: 'charla', label: 'Charla de 5 minutos', required: false, status: charlaOk ? 'ok' : 'info',
    detail: charlaOk ? (charla ? `"${charla.topic}" a las ${hm(charla.performed_at)}` : 'Registrada hoy') : 'No registra charla de 5 minutos hoy',
    refs: charlaOk && charlaId ? [{ kind: 'charla', id: charlaId, label: 'Charla' }] : [],
  });
  if (induction.length) {
    const badInd = induction.filter((d) => d.light === 'rojo');
    items.push({
      key: 'induccion', label: 'Inducción', required: false, status: badInd.length ? 'info' : 'ok',
      detail: badInd.length ? `${badInd.map(label).join(', ')}` : induction.map((d) => (d.expires_on ? `${d.name} vigente hasta ${dmy(d.expires_on)}` : `${d.name} registrada`)).join(', '),
      refs: fileRefs(induction),
    });
  }

  const faltas = items.filter((i) => i.required && i.status === 'falta').length;
  return {
    computed_at: new Date().toISOString(), date, event_at: at, source: ext ? 'ast' : 'propio',
    worker: { id: w.id, full_name: w.full_name, rut: w.rut, rut_fmt: formatRut(w.rut), job_title: w.job_title ?? null, site_id: w.site_id ?? null, site_name: w.site_name ?? null, active: Boolean(w.active), health: workerHealth(w) },
    items, faltas,
  };
}

export const faltasText = (snap) => snap.items.filter((i) => i.required !== false && i.status === 'falta').map((i) => i.short ?? i.detail).join('; ');

// Prevencionistas de la obra (con la obra asignada o sin obras asignadas); si no hay, la administración.
function reviewers(db, alert) {
  const access = db.prepare('SELECT site_id FROM site_access WHERE user_id = ?');
  const pick = (role) => db.prepare('SELECT id, full_name, email FROM users WHERE org_id = ? AND active = 1 AND role = ?').all(alert.org_id, role)
    .filter((u) => { if (!alert.site_id) return true; const s = access.all(u.id).map((x) => x.site_id); return !s.length || s.includes(alert.site_id); });
  const prev = pick('prevencionista');
  return prev.length ? prev : pick('admin_org');
}

// Faltas: evento en la línea de tiempo y aviso a prevención (bandeja, push de aviso y correo).
export function notifyFaltas(db, alert, snap, now = new Date()) {
  if (!snap?.faltas) return [];
  const who = snap.worker.full_name;
  const msg = `Revisar: el trabajador ${who} ${faltasText(snap)}.`;
  addEvent(db, alert, 'faltas', { detail: msg, at: now });
  const users = reviewers(db, alert);
  if (!users.length) return [];
  const info = loadInfo(db, alert);
  const title = `⚠️ Revisar faltas de ${who}`;
  const body = `${typeShort(alert.type)} en ${info.siteName}. ${msg}`;
  const ins = db.prepare(`INSERT OR IGNORE INTO notifications (org_id, user_id, channel, topic, ref_id, ref_key, title, body, link) VALUES (?,?,'app','alert_faltas',?,'',?,?,?)`);
  for (const u of users) ins.run(alert.org_id, u.id, alert.id, title.replace('⚠️ ', ''), body, `#/alertas?id=${alert.id}`);
  const text = [
    `En la emergencia reportada en ${info.siteName}${info.orgName ? ` (${info.orgName})` : ''} el trabajador afectado tenía faltas en su bitácora.`, '',
    msg, '',
    ...bitacoraText(snap).slice(2), '', `Reporte de la alerta (PDF): ${appUrl()}${alertReportUrl(alert.id)}`, '',
    'Revisa la alerta y la documentación del trabajador:', alertLink(alert.id),
  ].join('\n');
  for (const u of users) if (u.email) queueMail(db, { to: u.email, subject: `⚠️ Revisar: faltas de ${who} en la emergencia de ${info.siteName}`, text, kind: 'alerta' });
  const p = (async () => {
    const wp = alertOutbox.senders.push ? { pushToUsers: alertOutbox.senders.push } : await loadPush();
    await wp?.pushToUsers?.(db, users.map((u) => u.id), { title, body, url: `/#/alertas/${alert.id}`, tag: `alerta-${alert.id}-faltas`, kind: 'aviso' }, { urgency: 'normal', ttl: 3600 });
  })().catch(() => {});
  alertOutbox.pending.push(p);
  addEvent(db, alert, 'faltas_aviso', { detail: `Aviso de revisión a ${users.map((u) => u.full_name).join(', ')}`, at: now });
  return users;
}

// Crea la alerta con la bitácora del trabajador ya calculada (el correo a la empresa la incluye).
export async function createAlertWithBitacora(db, data, now = new Date()) {
  const snap = data.worker_id ? await workerBitacora(db, data.org_id, data.worker_id, data.event_at ?? now.toISOString()) : null;
  const res = createAlert(db, { ...data, bitacora: snap }, now);
  if (!res.duplicate && snap) {
    const req = snap.items.filter((i) => i.required);
    addEvent(db, res.alert, 'bitacora', { detail: `Bitácora de ${snap.worker.full_name}: ${req.filter((i) => i.status === 'ok' || i.status === 'aviso').length}/${req.length} exigidos al día`, at: now });
    notifyFaltas(db, res.alert, snap, now);
  }
  return res;
}


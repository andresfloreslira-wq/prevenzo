// Documentos imprimibles de terreno: charla de 5 minutos, AST/ART y permiso de trabajo, con todas las firmas,
// la autorización, el GPS, los cambios de sector y el logo de la empresa. Se usan en la vista para imprimir
// (Descargar PDF) y en la copia inmutable que se guarda en el repositorio (tiles: false → sin teselas de mapa,
// que piden sesión; queda la ubicación en texto con enlace).
import { HttpError } from './http.js';
import { esc, fmtDateTime, reportPage } from './report-html.js';
import { gpsBlock } from './gps-block.js';
import { scopeClause } from './queries.js';
import { formatRut } from './rut.js';
import { AST_STATUS, astEvents, loadAstRecord, locationHistory } from './ast.js';
import { ANSWER_LABEL } from './permits.js';
import { ACTIVITIES } from './ast-library.js';
import { permitDetail } from '../routes/permits.js';

const KIND = { charla5: 'Charla de 5 minutos', ast: 'AST / ART' };
const orgOf = (db, orgId) => db.prepare('SELECT id, name, rut, logo_data FROM organizations WHERE id = ?').get(orgId);
const clientOf = (db, orgId, siteId) => (siteId ? db.prepare('SELECT COALESCE(client_name, name) AS name, logo_data FROM sites WHERE id = ? AND org_id = ?').get(siteId, orgId) ?? null : null);
const sig = (src, who) => (src ? `<img class="sig" src="${esc(src)}" alt="Firma de ${esc(who)}">` : '<span class="muted">Sin firma</span>');

const STATUS_TONE = { vigente: 'verde', autorizada: 'verde', pendiente_autorizacion: 'amarillo', rechazada: 'rojo', cerrada: '' };

function locationsHtml(rows, tiles) {
  if (!rows.length) return '';
  return `<h3>Cambios de sector</h3><table><thead><tr><th>Fecha y hora</th><th>Nuevo sector</th><th>Informó</th><th>Ubicación</th></tr></thead><tbody>
${rows.map((l) => `<tr><td>${esc(fmtDateTime(l.at))}</td><td><b>${esc(l.sector)}</b>${l.note ? `<br><small>${esc(l.note)}</small>` : ''}</td><td>${esc(l.by_name ?? '')}</td>
<td>${gpsBlock({ lat: l.lat, lon: l.lon, accuracy: l.gps_accuracy, at: l.gps_at, label: 'GPS del cambio', tiles, width: 240, height: 130 })}</td></tr>`).join('')}</tbody></table>`;
}

function eventsHtml(events, labels) {
  if (!events.length) return '';
  return `<h3>Historial</h3><table><tbody>${events.map((e) => `<tr><td style="width:150px">${esc(fmtDateTime(e.at))}</td><td><b>${esc(labels[e.to_status] ?? e.to_status ?? '')}</b> · ${esc(e.actor_name ?? '')}${e.note ? `<br><small>${esc(e.note)}</small>` : ''}</td></tr>`).join('')}</tbody></table>`;
}

// Charla o AST. ctx: { db, user: { org_id } }.
export function charlaDocHtml(ctx, id, { tiles = true } = {}) {
  const scope = ctx.user ? scopeClause(ctx, 'c.site_id') : { sql: '', params: [] };
  const c = ctx.db.prepare(`SELECT c.*, s.name AS site_name, u.full_name AS conducted_by_name FROM charlas c
    JOIN sites s ON s.id = c.site_id JOIN users u ON u.id = c.conducted_by WHERE c.id = ? AND c.org_id = ?${scope.sql}`).get(id, ctx.user.org_id, ...scope.params);
  if (!c) throw new HttpError(404, 'La charla no existe.');
  const attendees = ctx.db.prepare(`SELECT w.full_name, w.rut, w.job_title, a.signature_png, a.signed_at FROM charla_attendees a
    JOIN workers w ON w.id = a.worker_id WHERE a.charla_id = ? ORDER BY w.full_name`).all(c.id);
  const ast = c.kind === 'ast' ? loadAstRecord(ctx.db, c.id) : null;
  const people = `<h3>${c.kind === 'ast' ? 'Personas que ejecutan el trabajo' : 'Asistentes'} (${attendees.length})</h3>
<table><thead><tr><th>#</th><th>Nombre</th><th>RUT</th><th>Cargo</th><th>Firma</th></tr></thead><tbody>
${attendees.map((a, i) => `<tr><td>${i + 1}</td><td>${esc(a.full_name)}</td><td>${esc(formatRut(a.rut))}</td><td>${esc(a.job_title ?? '')}</td><td>${sig(a.signature_png, a.full_name)}</td></tr>`).join('')}</tbody></table>`;
  const gps = gpsBlock({ lat: c.lat, lon: c.lon, accuracy: c.gps_accuracy, at: c.gps_at, label: c.kind === 'ast' ? 'Ubicación GPS al emitir la AST' : 'Ubicación GPS del registro', tiles });
  let body;
  if (c.kind === 'ast' && ast) {
    const st = AST_STATUS[ast.status] ?? ast.status;
    const banner = ast.status === 'pendiente_autorizacion' ? '<p class="alert">⚠ Trabajo NO rutinario pendiente de autorización: esta AST no autoriza a iniciar el trabajo.</p>'
      : ast.status === 'rechazada' ? '<p class="alert">⛔ AST rechazada: el trabajo no está autorizado.</p>' : '';
    const stepRows = ast.steps.map((s, i) => s.rows.map((r, j) => `<tr>${j === 0 ? `<td rowspan="${s.rows.length}"><b>${i + 1}.</b> ${esc(s.text)}</td>` : ''}<td>${esc(r.hazard)}</td><td>${esc(r.risk)}</td><td>${esc(r.control)}</td><td>${esc(r.responsible || '—')}</td></tr>`).join('')).join('');
    const tpl = ctx.db.prepare("SELECT data_json FROM form_custom WHERE org_id = ? AND kind = 'ast' AND key = 'template'").get(ctx.user.org_id);
    const extraDefs = tpl ? (JSON.parse(tpl.data_json).extra ?? []) : [];
    const extras = Object.entries(ast.extra).map(([k, v]) => `<div><b>${esc(extraDefs.find((f) => f.k === k)?.label ?? k)}</b>${esc(v)}</div>`).join('');
    body = `${banner}<div class="meta"><div><b>Trabajo</b>${esc(c.topic)}</div><div><b>Obra / sector</b>${esc(c.site_name)}${ast.area ? ` · ${esc(ast.area)}` : ''}</div>
<div><b>Fecha y hora</b>${esc(fmtDateTime(c.performed_at))}</div><div><b>Emitida por</b>${esc(c.conducted_by_name)}</div>
<div><b>¿Trabajo rutinario?</b>${ast.routine ? 'Sí' : 'No'}</div><div><b>Estado</b><span class="pill ${STATUS_TONE[ast.status] ?? ''}">${esc(st)}</span></div>
<div><b>Autorización</b>${ast.authorized_by_name ? `${esc(ast.authorized_by_name)} · ${esc(fmtDateTime(ast.authorized_at))}` : ast.routine && ast.status === 'vigente' ? 'No requiere (rutinario)' : 'Pendiente'}</div>
${ast.activities.length ? `<div><b>Actividades</b>${esc(ast.activities.map((a) => ACTIVITIES[a]?.name ?? a).join(', '))}</div>` : ''}${extras}</div>
<h3>Descripción del trabajo</h3><p>${esc(ast.description)}</p>
${ast.guide ? `<h3>Marcado en terreno${ast.guide.format_code ? ` · ${esc(ast.guide.format_code)}` : ''}</h3><div class="meta">
<div><b>Tipo de trabajo</b>${esc(ast.guide.types.map((t) => t.label).join(' · '))}</div>${ast.guide.fields.map((f) => `<div><b>${esc(f.label)}</b>${esc(f.value)}</div>`).join('')}
<div><b>Turno y clima</b>${ast.guide.shift === 'noche' ? 'Noche' : 'Día'}${ast.guide.weather.length ? ` · ${esc(ast.guide.weather.join(', '))}` : ''}</div>
${ast.guide.conditions.length ? `<div><b>Condiciones del lugar</b>${esc(ast.guide.conditions.map((c) => c.label).join(' · '))}</div>` : ''}
${ast.guide.stop ? `<div><b>Política «Detenerse»</b>${esc([...ast.guide.stop.motives, ast.guide.stop.note].filter(Boolean).join(' · '))}</div>` : ''}</div>
<table><thead><tr><th>#</th><th>Verificación antes de iniciar</th><th>Respuesta</th></tr></thead><tbody>
${ast.guide.checks.map((c, i) => `<tr><td>${i + 1}</td><td>${esc(c.text)}</td><td><span class="pill ${c.answer === 'no' ? 'critico' : c.answer === 'si' ? 'verde' : ''}">${c.answer === 'si' ? 'Sí' : c.answer === 'no' ? 'No' : 'No aplica'}</span></td></tr>`).join('')}</tbody></table>` : ''}
${ast.epp.length ? `<p><b>EPP requerido:</b> ${esc(ast.epp.join(', '))}</p>` : ''}
<h3>Análisis de la tarea</h3><table class="ast"><thead><tr><th style="width:22%">Paso</th><th>Peligro</th><th>Riesgo</th><th>Medida de control</th><th style="width:14%">Responsable</th></tr></thead><tbody>${stepRows}</tbody></table>
${ast.ai_used ? '<p><small>Peligros y controles propuestos con ayuda del asistente y revisados por el emisor.</small></p>' : ''}
${gps}${locationsHtml(locationHistory(ctx.db, 'ast', c.id), tiles)}${people}
<div class="signs"><div><b>Emisor / supervisor</b>${sig(c.relator_signature, c.conducted_by_name)}<br>${esc(c.conducted_by_name)}</div>
${ast.authorized_by_name || ast.status === 'rechazada' ? `<div><b>${ast.status === 'rechazada' ? 'Rechazó' : 'Autorizó'}</b>${sig(ast.auth_signature, ast.authorized_by_name ?? '')}<br>${esc(ast.authorized_by_name ?? '')} · ${esc(fmtDateTime(ast.authorized_at))}${ast.auth_note ? `<br><small>${esc(ast.auth_note)}</small>` : ''}</div>` : ''}</div>
${ast.closed_at ? `<p><b>Cerrada:</b> ${esc(ast.closed_by_name ?? '')} · ${esc(fmtDateTime(ast.closed_at))}</p>` : ''}
${eventsHtml(astEvents(ctx.db, c.id), { ...AST_STATUS, cambio_sector: 'Cambio de sector' })}`;
  } else {
    body = `<div class="meta"><div><b>Tipo</b>${esc(KIND[c.kind])}</div><div><b>Tema</b>${esc(c.topic)}</div><div><b>Obra</b>${esc(c.site_name)}</div>
<div><b>Fecha y hora</b>${esc(fmtDateTime(c.performed_at))}</div><div><b>Relator</b>${esc(c.conducted_by_name)}</div>${c.duration_min ? `<div><b>Duración</b>${esc(c.duration_min)} min</div>` : ''}</div>
${c.notes ? `<p>${esc(c.notes)}</p>` : ''}${c.kind === 'ast' ? '<p><small>AST en formato simple (registrada antes del formato con análisis por pasos).</small></p>' : ''}
${gps}${people}
${c.relator_signature ? `<div class="signs"><div><b>Relator</b>${sig(c.relator_signature, c.conducted_by_name)}<br>${esc(c.conducted_by_name)}</div></div>` : ''}`;
  }
  const title = c.kind === 'ast' ? 'Análisis seguro del trabajo (AST / ART)' : `Registro de ${KIND[c.kind].toLowerCase()}`;
  return reportPage({ org: orgOf(ctx.db, ctx.user.org_id), title, subtitle: `${c.site_name} · ${fmtDateTime(c.performed_at)}`, body, client: clientOf(ctx.db, ctx.user.org_id, c.site_id) });
}

const P_STATUS = { solicitado: 'Solicitado (no autoriza trabajar)', aprobado: 'Aprobado', vigente: 'Vigente', vencido: 'Vencido', rechazado: 'Rechazado', cerrado: 'Cerrado', anulado: 'Anulado' };

const itemsTable = (items) => `<table><tbody>${items.map((c) => `<tr><td>${esc(c.text)}${c.required === false ? ' <small>(opcional)</small>' : ''}${c.choice ? `<br><small>Opción: ${esc(c.choice)}</small>` : ''}${c.note ? `<br><small>Nota: ${esc(c.note)}</small>` : ''}</td><td style="width:60px"><b>${c.answer ? ANSWER_LABEL[c.answer] : '—'}</b></td></tr>`).join('')}</tbody></table>`;

// Permiso de trabajo. ctx: contexto de la petición (usa permitDetail).
export function permitDocHtml(ctx, id, { tiles = true } = {}) {
  const p = permitDetail(ctx, id);
  const req = p.requirements.map((r) => `<li>${r.ok ? '✔' : '✘'} <b>${esc(r.label)}</b>${r.details.length ? `<br><small>${r.details.map(esc).join('<br>')}</small>` : ''}</li>`).join('');
  const body = `${p.display_status === 'solicitado' ? '<p class="alert">⚠ Permiso por aprobar: no autoriza a iniciar el trabajo.</p>' : ''}
<div class="meta"><div><b>N°</b>${esc(p.code)}</div><div><b>Tipo</b>${esc(p.type_name)}</div><div><b>Estado</b>${esc(P_STATUS[p.display_status] ?? p.display_status)}</div>
<div><b>Obra / área</b>${esc(p.site_name)}${p.area ? ` · ${esc(p.area)}` : ''}</div><div><b>Desde</b>${esc(fmtDateTime(p.starts_at))}</div><div><b>Hasta</b>${esc(fmtDateTime(p.ends_at))}</div>
<div><b>Solicitó</b>${esc(p.requested_by_name)}</div><div><b>Aprobó</b>${esc(p.approved_by_name ?? '—')}${p.approved_at ? ` · ${esc(fmtDateTime(p.approved_at))}` : ''}</div>
${p.closed_at ? `<div><b>Cerró</b>${esc(p.closed_by_name ?? '')} · ${esc(fmtDateTime(p.closed_at))}</div>` : ''}
<div><b>AST / ART</b>${p.ast ? `${esc(p.ast.topic)} · ${esc(AST_STATUS[p.ast.status] ?? p.ast.status)}` : p.requires_ast ? 'Sin AST vinculada' : 'No requerida'}</div></div>
<h3>Trabajo a realizar</h3><p>${esc(p.description)}</p>
<h3>Requisitos para aprobar</h3><ul class="req">${req}</ul>
<h3>Ubicación</h3>${gpsBlock({ lat: p.lat, lon: p.lon, accuracy: p.gps_accuracy, at: p.gps_at, label: 'GPS al solicitar el permiso', tiles })}
${locationsHtml(p.locations, tiles)}
<h3>Verificaciones previas</h3>${itemsTable(p.checklist)}
${p.sections.map((s) => `<h3>${esc(s.name)} <small>(${s.required ? 'obligatorio' : 'opcional'})</small></h3>${s.items.some((i) => i.answer) ? itemsTable(s.items) : '<p><small>Sin llenar.</small></p>'}${s.filled_by_name ? `<p><small>Llenó: ${esc(s.filled_by_name)} · ${esc(fmtDateTime(s.filled_at))}</small></p>` : ''}`).join('')}
${p.measurement_defs.length ? `<h3>Mediciones</h3><table><tbody>${p.measurement_defs.map((d) => `<tr><td>${esc(d.label)}</td><td>${esc(p.measurements[d.id] ?? '—')} ${esc(d.unit)}</td><td><small>${d.min !== undefined ? `mín ${d.min} ` : ''}${d.max !== undefined ? `máx ${d.max}` : ''}</small></td></tr>`).join('')}</tbody></table>` : ''}
<h3>Ejecutantes</h3><table><thead><tr><th>Nombre</th><th>RUT</th><th>Cargo</th><th>Documentación</th><th>Firma</th></tr></thead><tbody>
${p.workers.map((w) => `<tr><td>${esc(w.full_name)}</td><td>${esc(w.rut_fmt)}</td><td>${esc(w.job_title ?? '')}</td><td>${w.blockers.length ? `<span class="pill rojo">Falta: ${esc(w.blockers.join(', '))}</span>` : '<span class="pill verde">Al día</span>'}</td><td>${sig(w.signature_png, w.full_name)}</td></tr>`).join('')}</tbody></table>
<div class="signs"><div><b>Solicitó</b><br>${esc(p.requested_by_name)}</div>${p.approved_by_name ? `<div><b>Aprobó (prevención)</b><br>${esc(p.approved_by_name)} · ${esc(fmtDateTime(p.approved_at))}</div>` : ''}${p.closed_at ? `<div><b>Cerró</b><br>${esc(p.closed_by_name ?? '')} · ${esc(fmtDateTime(p.closed_at))}</div>` : ''}</div>
${p.note ? `<p><b>Observaciones:</b> ${esc(p.note)}</p>` : ''}
${eventsHtml(p.events, { ...P_STATUS, cambio_sector: 'Cambio de sector', checklist: 'Checklist llenado' })}`;
  return reportPage({ org: orgOf(ctx.db, ctx.user.org_id), title: `Permiso de trabajo · ${p.type_name}`, subtitle: p.code, body, client: clientOf(ctx.db, ctx.user.org_id, p.site_id) });
}

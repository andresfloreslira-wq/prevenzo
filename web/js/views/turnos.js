// Turnos de trabajo: semana por trabajador, alta individual o por rango, patrón por bloques (4x4, 7x7…)
// y carga desde una planilla de Excel. El control diario de charlas y AST usa estos turnos.
import { $, html, mount } from '../util.js';
import { api } from '../api.js';
import { can, state } from '../state.js';
import { busy, closeButton, closeDrawer, openDrawer, showError, toast } from '../ui.js';
import { pageHead, siteOptions } from './shared.js';

let week = null;
const DOW = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
const hm = (iso) => new Date(iso).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' });
const dd = (day) => { const [, m, d] = day.split('-'); return `${d}/${m}`; };
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

export async function render(el) {
  const q = new URLSearchParams();
  if (week) q.set('week', week);
  if (state.siteFilter) q.set('site', state.siteFilter);
  const data = await api.get(`/api/turnos?${q}`);
  week = data.week;
  const workers = await api.get('/api/workers').then((r) => r.workers ?? []).catch(() => []);
  const rows = new Map();
  for (const s of data.shifts) {
    const r = rows.get(s.worker_id) ?? { name: s.full_name, title: s.job_title, rut: s.rut_fmt, byDay: {}, hours: 0 };
    (r.byDay[s.day] ??= []).push(s);
    r.hours += s.hours;
    rows.set(s.worker_id, r);
  }
  const write = can('people.write');
  const move = (n) => { const d = new Date(`${week}T12:00:00`); d.setDate(d.getDate() + n * 7); week = d.toISOString().slice(0, 10); render(el); };
  mount(el, html`${pageHead('Turnos', 'Quién trabaja cada día. Pasada la hora de corte, Prevenzo avisa si alguien en turno no tiene charla o AST.',
    write ? html`<button class="btn primary" id="tu-add" type="button">＋ Agregar turnos</button><button class="btn" id="tu-pat" type="button">🔁 Patrón 4x4 / 7x7</button>
      <button class="btn" id="tu-up" type="button">⬆️ Subir planilla</button><input type="file" id="tu-file" accept=".csv,text/csv" hidden><button class="btn" id="tu-tpl" type="button">Plantilla Excel</button>` : '')}
    <div class="filters"><button class="btn small" type="button" id="tu-prev">◀</button><b>Semana del ${dd(data.days[0])} al ${dd(data.days[6])}</b><button class="btn small" type="button" id="tu-next">▶</button><button class="btn small" type="button" id="tu-today">Hoy</button></div>
    <div class="tw"><table><thead><tr><th>Trabajador</th>${data.days.map((d, i) => html`<th style="${d === today() ? 'background:var(--soft, #e2f7f0)' : ''}">${DOW[i]} ${dd(d)}</th>`)}<th>Horas</th></tr></thead><tbody>
      ${[...rows.values()].map((r) => html`<tr><td>${r.name}<div class="hint">${r.title ?? ''}${r.rut ? ` · ${r.rut}` : ''}</div></td>
        ${data.days.map((d) => html`<td>${(r.byDay[d] ?? []).map((s) => html`<div class="pill info" style="margin:2px 0;white-space:nowrap">${hm(s.starts_at)}–${hm(s.ends_at)}${write ? html` <a href="#" data-del="${s.id}" title="Quitar turno" style="text-decoration:none">✕</a>` : ''}</div>${s.site_name ? html`<div class="hint">${s.site_name}</div>` : ''}`)}</td>`)}
        <td><b>${String(Math.round(r.hours * 10) / 10).replace('.', ',')} h</b></td></tr>`)}
      ${rows.size ? '' : html`<tr><td colspan="9" class="empty">Sin turnos esta semana. Agrégalos uno a uno, con un patrón 4x4 o subiendo la planilla.</td></tr>`}
    </tbody></table></div>`);
  $('#tu-prev').addEventListener('click', () => move(-1));
  $('#tu-next').addEventListener('click', () => move(1));
  $('#tu-today').addEventListener('click', () => { week = null; render(el); });
  el.onclick = async (e) => {
    const a = e.target.closest('[data-del]');
    if (!a) return;
    e.preventDefault();
    try { await api.del(`/api/turnos/${a.dataset.del}`); toast('Turno quitado.'); render(el); } catch (err) { showError(err); }
  };
  if (!write) return;
  $('#tu-add').addEventListener('click', () => openForm(workers, 'add', () => render(el)));
  $('#tu-pat').addEventListener('click', () => openForm(workers, 'pattern', () => render(el)));
  $('#tu-tpl').addEventListener('click', () => {
    const lines = ['RUT;Fecha;Inicio;Término;Obra', '12.345.678-5;01-12-2026;20:00;08:00;Municipalidad Las Condes', '12.345.678-5;02-12-2026;20:00;08:00;Municipalidad Las Condes'];
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([`﻿${lines.join('\r\n')}`], { type: 'text/csv;charset=utf-8' }));
    a.download = 'plantilla-turnos.csv'; a.click();
  });
  $('#tu-up').addEventListener('click', () => $('#tu-file').click());
  $('#tu-file').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const csv = await file.text();
      const r = await busy($('#tu-up'), () => api.post('/api/turnos/importar', { csv }));
      report(r);
      render(el);
    } catch (err) { showError(err); }
  });
}

function report(r) {
  toast(`${r.created} turno(s) agregado(s)${r.skipped_total ? ` · ${r.skipped_total} omitido(s)` : ''}.`);
  if (!r.skipped_total) return;
  openDrawer(html`${closeButton}<h3>Turnos omitidos</h3><p class="hint">Corrige y vuelve a cargar: los turnos que ya quedaron no se duplican.</p>
    <ul class="list">${r.skipped.map((s) => html`<li class="item">${s.ref}: ${s.reason}</li>`)}</ul>`);
}

function openForm(workers, mode, onDone) {
  const pattern = mode === 'pattern';
  const t = today();
  const d = openDrawer(html`${closeButton}<h3>${pattern ? 'Patrón de turnos' : 'Agregar turnos'}</h3>
    <form class="form" id="tf">
      <label>Trabajadores<select id="tf-w" multiple size="8" required>${workers.filter((w) => w.active !== false).map((w) => html`<option value="${w.id}">${w.full_name}${w.job_title ? ` · ${w.job_title}` : ''}</option>`)}</select></label>
      <p class="hint">Mantén Ctrl (o Cmd) para elegir varios, por ejemplo el técnico y el conductor de la cuadrilla.</p>
      <label>Obra<select id="tf-site"><option value="">— (la obra asignada al trabajador)</option>${siteOptions(state.siteFilter)}</select></label>
      ${pattern
    ? html`<div class="grid g2"><label>Primer día de trabajo<input id="tf-from" type="date" required value="${t}"></label><label>Hasta<input id="tf-until" type="date" required></label></div>
      <div class="grid g2"><label>Días de trabajo<input id="tf-on" type="number" min="1" max="31" value="4" required></label><label>Días de descanso<input id="tf-off" type="number" min="0" max="31" value="4" required></label></div>`
    : html`<div class="grid g2"><label>Desde<input id="tf-from" type="date" required value="${t}"></label><label>Hasta (opcional)<input id="tf-until" type="date"></label></div>`}
      <div class="grid g2"><label>Hora de inicio<input id="tf-s" type="time" required value="20:00"></label><label>Hora de término<input id="tf-e" type="time" required value="08:00"></label></div>
      <p class="hint">Si el término es menor que el inicio, el turno termina al día siguiente (turno de noche).</p>
      <button class="btn primary" type="submit">Guardar</button></form>`);
  if (pattern) { const u = new Date(); u.setMonth(u.getMonth() + 3); $('#tf-until', d).value = u.toISOString().slice(0, 10); }
  $('#tf', d).addEventListener('submit', async (e) => {
    e.preventDefault();
    const ids = [...$('#tf-w', d).selectedOptions].map((o) => o.value);
    const body = { worker_ids: ids, site_id: $('#tf-site', d).value || null, start: $('#tf-s', d).value, end: $('#tf-e', d).value };
    try {
      const r = pattern
        ? await api.post('/api/turnos/patron', { ...body, from: $('#tf-from', d).value, until: $('#tf-until', d).value, on: Number($('#tf-on', d).value), off: Number($('#tf-off', d).value) })
        : await api.post('/api/turnos', { ...body, day: $('#tf-from', d).value, until: $('#tf-until', d).value || null });
      closeDrawer();
      report(r);
      onDone();
    } catch (err) { showError(err); }
  });
}

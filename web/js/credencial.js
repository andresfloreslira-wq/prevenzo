// Página pública que abre el QR de la credencial: muestra si el trabajador tiene sus requisitos al día.
import { html, mount } from './util.js';

const root = document.getElementById('root');
const token = new URLSearchParams(location.search).get('t') ?? '';
const fmt = (iso) => (iso ? iso.slice(0, 10).split('-').reverse().join('-') : '');
const ICON = { verde: '✔', amarillo: '⚠', rojo: '✘' };
const CLS = { verde: 'ok', amarillo: 'warn', rojo: 'crit' };

async function load() {
  let d;
  try {
    const res = await fetch(`/api/public/credencial/${encodeURIComponent(token)}`, { headers: { Accept: 'application/json' } });
    d = await res.json();
    if (!res.ok) throw new Error(d.error || 'Credencial no válida');
  } catch (err) {
    mount(root, html`<div class="panel cred-view"><h1>Credencial no válida</h1><p>${err.message}</p></div>`);
    return;
  }
  mount(root, html`<div class="panel cred-view">
    <div class="cred-state ${d.ok ? 'ok' : 'crit'}">${d.ok ? '✔ Habilitado: requisitos al día' : d.active ? '✘ Con requisitos vencidos o faltantes' : '✘ Trabajador inactivo'}</div>
    <div class="cred-body">${d.has_photo ? html`<img class="cred-photo" src="/api/public/credencial/${encodeURIComponent(token)}/foto" alt="Foto del trabajador">` : ''}
      <div><h1>${d.full_name}</h1><div class="mono">${d.rut_masked}</div><div>${d.job_title ?? ''}</div><div class="hint">${d.org_name}</div></div></div>
    ${d.requirements.length ? html`<h2>Licencias y cursos</h2><ul class="cred-list">${d.requirements.map((r) => html`<li><span class="pill ${CLS[r.light]}">${ICON[r.light]}</span> ${r.name}${r.expires_on ? html` <span class="hint">vence ${fmt(r.expires_on)}</span>` : ''}</li>`)}</ul>` : html`<p class="hint">Su cargo no tiene requisitos definidos.</p>`}
    ${d.today ? html`<h2>Hoy</h2><ul class="cred-list"><li>${d.today.charla ? '✔' : '—'} Charla de 5 minutos</li><li>${d.today.ast ? '✔' : '—'} AST/ART del trabajo</li><li>${d.today.permit ? `✔ Permiso de trabajo vigente: ${d.today.permit}` : '— Sin permiso de trabajo vigente'}</li></ul>` : ''}
    <p class="hint">Consultado el ${new Date(d.checked_at).toLocaleString('es-CL')} · Prevenzo</p></div>`);
}
load();

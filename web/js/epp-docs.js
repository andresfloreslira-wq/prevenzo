// Enlaces a los documentos de EPP de un trabajador: formato Prevenzo y, si la empresa subió el suyo, su formato.
import { html } from './util.js';
import { api } from './api.js';
import { hasModule } from './state.js';

export const EPP_MOTIVOS = ['Entrega inicial', 'Reposición por desgaste', 'Cambio por daño', 'Pérdida', 'Cambio de talla', 'Otro'];

let cache = null;
// Formato propio de la empresa para entrega de EPP (el activo), o null.
export async function companyEppForm() {
  if (!hasModule('formatos')) return null;
  if (cache) return cache.value;
  try {
    const r = await api.get('/api/forms');
    cache = { value: (r.forms ?? []).find((f) => f.kind === 'epp' && f.active) ?? null };
  } catch { cache = { value: null }; }
  return cache.value;
}
export const resetEppFormCache = () => { cache = null; };

export function eppDocButtons(workerId, form, { from = '', to = '' } = {}) {
  const qs = [from ? `from=${from}` : '', to ? `to=${to}` : ''].filter(Boolean).join('&');
  return html`<a class="btn small" href="/api/reports/epp/${workerId}${qs ? `?${qs}` : ''}" target="_blank" rel="noopener">📄 Formato de entrega EPP (PDF)</a>
    ${form ? html`<a class="btn small" href="/api/forms/${form.id}/fill?worker=${workerId}${qs ? `&${qs}` : ''}" target="_blank" rel="noopener">🏢 Formato de la empresa (PDF)</a>
      <a class="btn small" href="/api/forms/${form.id}/fill?worker=${workerId}&format=docx${qs ? `&${qs}` : ''}">⬇️ Word</a>` : ''}`;
}

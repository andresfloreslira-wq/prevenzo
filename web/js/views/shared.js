import { html } from '../util.js';
import { state } from '../state.js';

export const pageHead = (title, sub = '', actions = '') => html`
  <div class="top">
    <div><h1>${title}</h1>${sub ? html`<div class="sub">${sub}</div>` : ''}</div>
    <div class="actions">${actions}</div>
  </div>`;

export const siteParam = (prefix = '?') => (state.siteFilter ? `${prefix}site=${encodeURIComponent(state.siteFilter)}` : '');

export const siteOptions = (selected = '') =>
  state.sites.filter((s) => s.active).map((s) => html`<option value="${s.id}" ${s.id === selected ? 'selected' : ''}>${s.name}</option>`);

export const userOptions = (selected = '') =>
  state.users.map((u) => html`<option value="${u.id}" ${u.id === selected ? 'selected' : ''}>${u.full_name}</option>`);

export const photoField = (id = 'photos', label = 'Fotos') => html`
  <label for="${id}">${label}
    <input id="${id}" type="file" accept="image/*" capture="environment" multiple>
  </label>`;

export const downloadUrl = (path, params = {}) => {
  const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v)).toString();
  return qs ? `${path}?${qs}` : path;
};

// Zonas ya usadas: sugerirlas mantiene los nombres parejos y el mapa de riesgo agrupa bien.
export const areaDatalist = () => html`<datalist id="areas-list">${(state.areas ?? []).map((a) => html`<option value="${a}"></option>`)}</datalist>`;

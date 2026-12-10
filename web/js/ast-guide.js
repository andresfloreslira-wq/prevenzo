// AST guiada: el trabajador marca el tipo de trabajo y las condiciones del lugar, y el sistema propone los riesgos de la
// matriz, las medidas de control, el EPP y los pasos. Seis pantallas cortas y después las firmas de la cuadrilla.
// Lo propuesto se calcula en el teléfono (funciona sin señal); «Revisar con IA» agrega lo que falte cuando hay conexión.
import { $, $$, html, mount, newId } from './util.js';
import { api } from './api.js';
import { submit } from './offline.js';
import { state } from './state.js';
import { busy, closeButton, closeDrawer, getPosition, openDrawer, reverseAddress, showError, startGps, toast } from './ui.js';
import { createSigPad } from './sigpad.js';
import { siteOptions } from './views/shared.js';

const FORM_ALL = ['work', 'place', 'risks', 'epp', 'checks', 'steps'];
const TITLES = { work: 'El trabajo', place: 'El lugar hoy', risks: 'Riesgos y medidas', epp: 'Protección personal', checks: 'Antes de iniciar', steps: 'Etapas de la tarea' };
const NEXT_TO = { place: 'Siguiente: el lugar', risks: 'Siguiente: riesgos', epp: 'Siguiente: EPP', checks: 'Siguiente: verificación', steps: 'Siguiente: etapas', pick: 'Siguiente: cuadrilla' };

// Lo que se marcará solo en «Riesgos previstos» del Word, según los riesgos y el trabajo elegidos (didáctico).
function prevMarksFor(guide, riskIds, typeIds) {
  const p = guide.prev;
  const on = new Set(p.base);
  for (const id of riskIds) for (const l of p.by_risk[id] ?? []) on.add(l);
  for (const id of typeIds) for (const l of p.by_type[id] ?? []) on.add(l);
  return { on: p.all.filter((l) => on.has(l)), others: riskIds.map((id) => p.others[id]).filter(Boolean) };
}

// Personas que caben en la asistencia del formato (5 filas × 2 columnas).
const MAX_CREW = 10;

export function openGuidedAst(onDone, { workers, meta, preset = {}, pickView, signView, filterPick, openFull }) {
  const guide = meta.guide;
  // Pasos de la guía: un formato puede omitir los que su Word no tiene (p. ej. EPP y verificación en REG-SSTMA-012).
  const FORM = FORM_ALL.filter((x) => !(guide.skip ?? []).includes(x));
  const NEXT = Object.fromEntries(FORM.map((x, i) => [x, NEXT_TO[FORM[i + 1] ?? 'pick']]));
  const riskOf = (id) => guide.risks.find((r) => r.id === id);
  const activeSites = state.sites.filter((s) => s.active);
  const hour = new Date().getHours();
  const d = {
    site_id: activeSites.some((s) => s.id === preset.site_id) ? preset.site_id : state.siteFilter || activeSites[0].id,
    address: preset.area ?? '', types: [], other: '', fields: {}, shift: hour >= 20 || hour < 7 ? 'noche' : 'dia', weather: [], conditions: [], notes: '',
    risks: {}, custom: [], epp: [], eppTouched: false, checks: {}, stop: { motives: [], note: '' }, steps: [], stepsTouched: false, alerts: [],
    selected: [], signatures: {}, index: 0, ai_used: false,
  };
  let step = 'work';
  let pad = null;
  let options = [];
  const drawer = openDrawer(html``);
  drawer.classList.add('wide');
  const gps = startGps(drawer);
  // Dirección del trabajo desde el GPS del celular: se llena sola si el campo está vacío; el botón la vuelve a tomar.
  const addrStatus = (t) => { const el = $('#ag-addr-st', drawer); if (el) el.textContent = t; };
  const fillAddress = async (force = false) => {
    if (!force && d.address) return;
    addrStatus('📍 Buscando la dirección con el GPS…');
    const pos = force ? (await getPosition({ precise: true, timeout: 12000 })) ?? gps.pos : await gps.ready;
    if (!pos) { addrStatus('No se pudo leer el GPS. Activa la ubicación del celular o escribe la dirección.'); return; }
    const text = await reverseAddress(pos);
    if (!text) { addrStatus('No se encontró la dirección de este punto. Escríbela a mano.'); return; }
    const input = $('#ag-addr', drawer);
    if (!force && (d.address || input?.value.trim())) { addrStatus(''); return; } // el técnico ya escribió algo
    d.address = text; d.address_auto = true;
    if (input) input.value = text;
    addrStatus('Dirección tomada del GPS del celular. Corrígela si no es exacta.');
  };
  const nameOf = (id) => workers.find((w) => w.id === id)?.full_name ?? '';

  // ── Lo que corresponde a lo marcado (mismas reglas que el servidor)
  const suggestion = () => {
    const ts = guide.types.filter((t) => d.types.includes(t.id));
    const cs = guide.conditions.filter((c) => d.conditions.includes(c.id));
    const seen = new Set();
    return {
      risks: [...new Set([...ts.flatMap((t) => t.risks), ...cs.flatMap((c) => c.risks)])],
      steps: ts.flatMap((t) => t.steps).filter((s) => !seen.has(s.text) && seen.add(s.text)).slice(0, 10),
      alerts: cs.filter((c) => c.alert).map((c) => c.alert), stop: cs.some((c) => c.stop),
    };
  };
  const onRisks = () => guide.risks.filter((r) => d.risks[r.id]?.on);
  // «Riesgos previstos» del Word: se marcan solos según los riesgos y el trabajo; el técnico puede marcar o desmarcar.
  const prevNow = () => {
    const m = prevMarksFor(guide, onRisks().map((r) => r.id), d.types);
    if (!d.prevTouched) { d.prev = m.on; d.prevOther = m.others.join(', '); }
    return m;
  };
  const prevPreview = () => {
    prevNow();
    return html`<div class="ag-prev"><b>📄 Riesgos previstos del formato ${guide.format_code}</b>
      <p class="hint" style="margin:2px 0 8px">Se marcan solos con los riesgos de abajo. Toca para marcar o quitar.</p>
      ${chips('prev', guide.prev.all.map((l) => [l, l]), d.prev)}
      <label style="margin-top:8px">Otros riesgos<input id="ag-prev-other" maxlength="300" value="${d.prevOther ?? ''}" placeholder="Ej.: radiación UV, agresión de terceros"></label></div>`;
  };
  function sync() {
    const s = suggestion();
    for (const id of s.risks) if (!d.risks[id]) d.risks[id] = { on: true, auto: true, measures: [...riskOf(id).measures], extra: [] };
    // Lo que el sistema marcó solo y ya no corresponde se desmarca; lo que tocó la persona se respeta.
    for (const [id, r] of Object.entries(d.risks)) if (r.auto && !s.risks.includes(id)) delete d.risks[id];
    if (!d.stepsTouched) d.steps = s.steps.map((x) => ({ text: x.text, risk_id: x.risk, risk: x.harm ?? riskOf(x.risk)?.label ?? '', control: x.control }));
    if (!d.eppTouched) d.epp = [...new Set([...guide.epp_base, ...onRisks().flatMap((r) => r.epp)])];
    d.alerts = [...new Set([...s.alerts, ...d.alerts.filter((a) => a.startsWith('✨'))])];
  }
  const stopped = () => Object.values(d.checks).includes('no') || suggestion().stop;

  // ── Pantallas
  const head = (extra = '') => {
    const i = FORM.indexOf(step);
    return html`${closeButton}<div class="ag-head"><span class="ag-step">Paso ${i + 1} de ${FORM.length}</span><h3>${TITLES[step]}</h3>
      <div class="chk-ticks" aria-hidden="true">${FORM.map((_, k) => html`<i class="${k <= i ? 'ok' : ''}"></i>`)}</div></div>${extra}`;
  };
  const foot = () => html`<div class="ag-foot"><button class="btn" type="button" data-act="back" ${step === 'work' ? 'hidden' : ''}>Volver</button><button class="btn primary" type="submit">${NEXT[step]}</button></div>`;
  const chips = (name, list, picked) => html`<div class="fx-chips ag-chips">${list.map(([v, l]) => html`<label><input type="checkbox" name="${name}" value="${v}" ${picked.includes(v) ? 'checked' : ''}>${l}</label>`)}</div>`;
  const alerts = () => (d.alerts.length ? html`<div class="ag-alerts">${d.alerts.map((a) => html`<div class="fx-banner ${/detenerse|no se trabaja/i.test(a) ? 'crit' : 'warn'}">⚠️ <span>${a.replace(/^✨\s*/, '')}</span></div>`)}</div>` : '');

  const riskCard = (r, st) => html`<div class="ag-risk ${st?.on ? 'on' : ''}" data-risk="${r.id}">
    <label class="ag-risk-h"><input type="checkbox" data-risk-on ${st?.on ? 'checked' : ''}><span class="ag-box" aria-hidden="true"></span><span class="ag-risk-n">${r.label}</span><span class="pill mute">${guide.matrix_ref} ${r.code}</span></label>
    ${st?.on ? html`<div class="fx-chips ag-chips ag-ms">${[...r.measures, ...st.extra].map((m) => html`<label><input type="checkbox" data-m value="${m}" ${st.measures.includes(m) ? 'checked' : ''}>${st.extra.includes(m) ? '✨ ' : ''}${m}</label>`)}</div>` : ''}</div>`;
  const customCard = (c, i) => html`<div class="ag-risk on"><div class="ag-risk-h"><span class="ag-risk-n">${c.label}</span><span class="pill info">Matriz</span><button class="btn small" type="button" data-act="rm-custom" data-i="${i}" aria-label="Quitar ${c.label}">✕</button></div>
    <div class="hint" style="margin:2px 0 0">${c.measures.join(' · ')}</div></div>`;

  const views = {
    work: () => html`${head(html`<p class="hint">${guide.intro} <button class="linkbtn" type="button" data-act="full">Usar el formato completo</button></p>`)}
      <form class="form" id="ag-form">
        <label for="ag-site">Obra o contrato<select id="ag-site">${siteOptions(d.site_id)}</select></label>
        <label for="ag-addr">Dirección exacta del trabajo<input id="ag-addr" data-dictate required maxlength="200" value="${d.address}" placeholder="Calle, número y comuna" autocomplete="off"></label>
        <div class="ag-addr-gps"><button class="btn small" type="button" data-act="addr-gps">📍 Usar mi ubicación</button><span class="hint" id="ag-addr-st" role="status">${d.address_auto ? 'Dirección tomada del GPS del celular. Corrígela si no es exacta.' : ''}</span></div>
        <div><b class="ag-q">¿Qué trabajo van a hacer?</b><span class="hint"> Marca uno o más</span>${chips('type', guide.types.map((t) => [t.id, t.label]), d.types)}</div>
        <label for="ag-other" id="ag-other-l" ${d.types.some((id) => guide.types.find((t) => t.id === id)?.other) ? '' : 'hidden'}>¿Cuál otro trabajo?<input id="ag-other" data-dictate maxlength="200" value="${d.other}"></label>
        <div class="row2">${guide.fields.map((f) => html`<label>${f.label}<input data-field="${f.k}" maxlength="80" value="${d.fields[f.k] ?? ''}" autocomplete="off"></label>`)}</div>
        ${guide.ask_shift === false ? '' : html`<div class="row2"><div><b class="ag-q">Turno</b><div class="seg" style="margin-top:6px"><label><input type="radio" name="shift" value="dia" ${d.shift === 'dia' ? 'checked' : ''}>Día</label><label><input type="radio" name="shift" value="noche" ${d.shift === 'noche' ? 'checked' : ''}>Noche</label></div></div>
          <div><b class="ag-q">Clima al iniciar</b>${chips('weather', guide.weather.map((w) => [w, w]), d.weather)}</div></div>`}
        ${gps.line()}${foot()}
      </form>`,
    place: () => html`${head(html`<p class="hint">Marca lo que hay hoy en el sitio. Con eso Prevenzo te propone los riesgos y las medidas.</p>`)}
      <form class="form" id="ag-form">
        ${guide.prev ? html`<b class="ag-q">Condiciones del entorno <span class="hint">(se marcan en el formato ${guide.format_code})</span></b>
          ${chips('cond', guide.conditions.slice(0, 8).map((c) => [c.id, c.label]), d.conditions)}
          <b class="ag-q" style="margin-top:6px">Además, ¿hay algo de esto hoy?</b>
          ${chips('cond', guide.conditions.slice(8).map((c) => [c.id, c.label]), d.conditions)}`
        : chips('cond', guide.conditions.map((c) => [c.id, c.label]), d.conditions)}
        <label for="ag-notes">${guide.prev ? 'Observaciones (van al formato)' : '¿Algo especial hoy? (opcional)'}<textarea id="ag-notes" maxlength="600" rows="2" placeholder="Ej.: poste inclinado, vehículos estacionados bajo el punto, vecino molesto">${d.notes}</textarea></label>
        ${foot()}
      </form>`,
    risks: () => {
      const on = onRisks();
      const off = guide.risks.filter((r) => !d.risks[r.id]?.on);
      return html`${head(html`<p class="hint">Estos son los riesgos de tu trabajo según la matriz ${guide.matrix_ref}. Revisa con la cuadrilla y deja marcadas las medidas que <b>sí van a aplicar</b>.</p>`)}
      ${alerts()}
      ${guide.prev ? prevPreview() : ''}
      <div class="actions" style="margin:0 0 10px"><button class="btn" type="button" data-act="ai">✨ ${meta.ai ? 'Revisar con IA' : 'Revisar lo que falta'}</button></div>
      <form class="form" id="ag-form">
        ${on.map((r) => riskCard(r, d.risks[r.id]))}${d.custom.map(customCard)}
        ${on.length + d.custom.length === 0 ? html`<p class="empty">No hay riesgos marcados. Marca los que correspondan abajo.</p>` : ''}
        ${off.length ? html`<details class="ag-more" ${on.length ? '' : 'open'}><summary>Otros riesgos de la matriz (${off.length})</summary>${off.map((r) => riskCard(r, null))}</details>` : ''}
        ${options.length ? html`<select class="fx-suggest" id="ag-matrix" aria-label="Agregar un riesgo de la matriz IPER o la biblioteca"><option value="">＋ Agregar un riesgo de la matriz IPER o la biblioteca…</option>${options.map((e, i) => html`<option value="${i}">${e.source === 'iper' ? 'IPER · ' : ''}${e.hazard} → ${e.risk}</option>`)}</select>` : ''}
        ${foot()}
      </form>`;
    },
    epp: () => html`${head(html`<p class="hint">Según los riesgos marcados, la cuadrilla necesita esto. Agrega o quita lo que corresponda.</p>`)}
      <form class="form" id="ag-form">${chips('epp', guide.epp.map((e) => [e, e]), d.epp)}${foot()}</form>`,
    checks: () => html`${head(html`<p class="hint">Responde con la cuadrilla. Si alguna es <b>No</b>: no inicien y apliquen la Política «Detenerse».</p>`)}
      <form class="form" id="ag-form">
        ${guide.checks.map((c, i) => html`<div class="qa" data-check="${c.id}"><div class="q"><span class="qn">${i + 1}</span><span>${c.text}</span></div>
          <div class="seg"><label><input type="radio" name="k-${c.id}" value="si" ${d.checks[c.id] === 'si' ? 'checked' : ''}>Sí</label><label class="no"><input type="radio" name="k-${c.id}" value="no" ${d.checks[c.id] === 'no' ? 'checked' : ''}>No</label><label><input type="radio" name="k-${c.id}" value="na" ${d.checks[c.id] === 'na' ? 'checked' : ''}>No aplica</label></div></div>`)}
        <div id="ag-stop">${stopBox()}</div>
        ${foot()}
      </form>`,
    steps: () => html`${head(html`<p class="hint">Estos son los pasos habituales de tu trabajo. Ajusta lo que hoy sea distinto: qué voy a hacer, qué puede pasar y cómo lo evito.</p>`)}
      <datalist id="ag-risks">${guide.risks.map((r) => html`<option value="${r.label}"></option>`)}</datalist>
      <form class="form" id="ag-form">
        <div id="ag-steps">${d.steps.map((s, i) => html`<div class="ag-st" data-st data-rid="${s.risk_id ?? ''}">
          <div class="ag-st-h"><span class="qn">${i + 1}</span><textarea data-f="text" rows="2" maxlength="300" placeholder="¿Qué voy a hacer?" aria-label="Paso ${i + 1}">${s.text}</textarea><button class="btn small" type="button" data-act="rm-step" data-i="${i}" aria-label="Quitar paso ${i + 1}">✕</button></div>
          <label>¿Qué puede pasar?<textarea data-f="risk" data-dictate rows="2" maxlength="300">${s.risk}</textarea></label>
          <label>¿Cómo lo evito?<textarea data-f="control" rows="2" maxlength="600">${s.control}</textarea></label></div>`)}</div>
        <button class="btn small" type="button" data-act="add-step">+ Agregar paso</button>
        ${foot()}
      </form>`,
    pick: () => pickView(workers, d, 'Cuadrilla que hará el trabajo', 'Siguiente: firmas', MAX_CREW),
    sign: () => signView(nameOf(d.selected[d.index]), d, 'Al firmar declara que participó en esta AST y entiende los riesgos y controles.'),
    relator: () => html`${closeButton}<h3>Firma de quien emite</h3>
      <p><b>${state.me.full_name}</b><br><span class="hint">Supervisor o responsable que emite la AST.</span></p>
      <div class="sigwrap"><canvas aria-label="Zona de firma del emisor"></canvas></div>
      <div class="actions" style="margin-top:12px"><button class="btn" type="button" data-act="clear">Borrar</button><button class="btn" type="button" data-act="skip-relator">Omitir</button><button class="btn primary" type="button" data-act="sign-relator">Firmar y continuar</button></div>`,
    confirm: () => {
      const other = d.types.some((id) => guide.types.find((t) => t.id === id)?.other);
      return html`${closeButton}<h3>Confirmar AST</h3>
      ${stopped() ? html`<div class="fx-banner crit">⛔ <span>TRABAJO DETENIDO<small>Se avisará a supervisión y prevención. No se inicia hasta que uno de ellos lo autorice.</small></span></div>`
    : other ? html`<div class="fx-banner warn">⚠️ <span>Quedará PENDIENTE DE AUTORIZACIÓN<small>Es un trabajo fuera de lo habitual: se avisará a supervisión y prevención.</small></span></div>`
      : html`<div class="fx-banner ok">✅ <span>Quedará VIGENTE<small>Se puede trabajar con estas medidas.</small></span></div>`}
      <dl class="kv"><dt>Trabajo</dt><dd>${typeLabels().join(' + ')}</dd><dt>Dónde</dt><dd>${d.address}</dd>
        <dt>Riesgos</dt><dd>${onRisks().length + d.custom.length} con ${onRisks().reduce((n, r) => n + d.risks[r.id].measures.length, 0) + d.custom.reduce((n, c) => n + c.measures.length, 0)} medida(s) de control</dd>
        <dt>Pasos</dt><dd>${d.steps.length}</dd><dt>Cuadrilla</dt><dd>${d.selected.map(nameOf).join(', ')}</dd></dl>
      ${gps.line()}
      <div class="actions"><button class="btn" type="button" data-act="back-sign">Volver</button><button class="btn primary" type="button" data-act="save">Emitir AST</button></div>`;
    },
  };
  const typeLabels = () => guide.types.filter((t) => d.types.includes(t.id)).map((t) => (t.other ? d.other || t.label : t.label));
  function stopBox() {
    if (!stopped()) return '';
    return html`<div class="fx-banner crit">⛔ <span>NO INICIEN: ${guide.stop.title}<small>${guide.stop.steps.map((s, i) => `${i + 1}. ${s}`).join(' · ')}</small></span></div>
      <div><b class="ag-q">Motivo de la detención</b>${chips('motive', guide.stop.motives.map((m) => [m, m]), d.stop.motives)}</div>
      <label for="ag-stop-note">¿Qué pasa y qué hay que corregir?<textarea id="ag-stop-note" rows="2" maxlength="600">${d.stop.note}</textarea></label>
      <p class="hint">${guide.stop.note} La AST se emite igual, con el trabajo detenido, y se avisa a supervisión y prevención para que lo autoricen cuando esté corregido.</p>`;
  }

  function paint() {
    mount(drawer, views[step]());
    pad = step === 'sign' || step === 'relator' ? createSigPad($('canvas', drawer)) : null;
    drawer.scrollTop = 0;
  }
  const vals = (name) => $$(`[name="${name}"]:checked`, drawer).map((i) => i.value);
  // Guarda en el borrador lo que hay en pantalla (antes de cambiar de pantalla o de volver a dibujar).
  function read() {
    if (step === 'work') {
      Object.assign(d, { site_id: $('#ag-site', drawer).value, address: $('#ag-addr', drawer).value.trim(), types: vals('type'), other: $('#ag-other', drawer).value.trim(), weather: vals('weather'), shift: vals('shift')[0] ?? d.shift });
      d.fields = Object.fromEntries($$('[data-field]', drawer).map((i) => [i.dataset.field, i.value.trim()]).filter(([, v]) => v));
    } else if (step === 'place') {
      d.conditions = vals('cond'); d.notes = $('#ag-notes', drawer).value.trim();
    } else if (step === 'risks') {
      if (guide.prev) {
        const now = vals('prev'); const other = $('#ag-prev-other', drawer)?.value.trim() ?? '';
        if (now.length !== (d.prev ?? []).length || now.some((l) => !d.prev.includes(l)) || other !== (d.prevOther ?? '')) d.prevTouched = true;
        d.prev = now; d.prevOther = other;
      }
      for (const card of $$('[data-risk]', drawer)) {
        const id = card.dataset.risk;
        const on = $('[data-risk-on]', card).checked;
        const ms = $$('[data-m]:checked', card).map((i) => i.value);
        const prev = d.risks[id];
        if (on && !prev?.on) d.risks[id] = { on: true, auto: false, measures: [...riskOf(id).measures], extra: prev?.extra ?? [] };
        else if (!on && prev?.on) d.risks[id] = { ...prev, on: false, auto: false };
        else if (on && (ms.length !== prev.measures.length || ms.some((m) => !prev.measures.includes(m)))) d.risks[id] = { ...prev, measures: ms, auto: false };
      }
    } else if (step === 'epp') {
      const now = vals('epp');
      if (now.length !== d.epp.length || now.some((e) => !d.epp.includes(e))) d.eppTouched = true;
      d.epp = now;
    } else if (step === 'checks') {
      for (const c of guide.checks) { const v = vals(`k-${c.id}`)[0]; if (v) d.checks[c.id] = v; }
      if ($('#ag-stop-note', drawer)) d.stop = { motives: vals('motive'), note: $('#ag-stop-note', drawer).value.trim() };
    } else if (step === 'steps') {
      const now = $$('[data-st]', drawer).map((s) => {
        const risk = $('[data-f="risk"]', s).value.trim();
        return { text: $('[data-f="text"]', s).value.trim(), risk, control: $('[data-f="control"]', s).value.trim(), risk_id: guide.risks.find((r) => r.label === risk)?.id ?? (s.dataset.rid || null) };
      });
      if (JSON.stringify(now) !== JSON.stringify(d.steps.map(({ text, risk, control, risk_id }) => ({ text, risk, control, risk_id: guide.risks.find((r) => r.label === risk)?.id ?? null })))) d.stepsTouched = true;
      d.steps = now;
    }
  }
  // Qué falta en la pantalla actual (null si está completa).
  function problem() {
    if (step === 'work') {
      if (d.address.length < 4) return 'Escribe la dirección exacta del trabajo.';
      if (!d.types.length) return 'Marca qué trabajo van a hacer.';
      if (d.types.some((id) => guide.types.find((t) => t.id === id)?.other) && d.other.length < 5) return 'Escribe cuál es el otro trabajo.';
    } else if (step === 'risks') {
      if (!onRisks().length && !d.custom.length) return 'Marca los riesgos de tu trabajo.';
      const empty = onRisks().find((r) => !d.risks[r.id].measures.length);
      if (empty) return `«${empty.label}»: marca al menos una medida de control.`;
    } else if (step === 'epp') {
      if (!d.epp.length) return 'Marca el EPP que usará la cuadrilla.';
    } else if (step === 'checks') {
      const missing = guide.checks.filter((c) => !d.checks[c.id]);
      if (missing.length) { missing.forEach((c) => $(`[data-check="${c.id}"]`, drawer)?.classList.add('miss')); $('.qa.miss', drawer)?.scrollIntoView({ block: 'center' }); return `Faltan ${missing.length} pregunta(s) por responder.`; }
      if (stopped() && !d.stop.motives.length && !d.stop.note) return 'Indica el motivo de la detención.';
    } else if (step === 'steps') {
      d.steps = d.steps.filter((s) => s.text || s.risk || s.control);
      if (!d.steps.length) return 'Agrega al menos un paso de la tarea.';
      const i = d.steps.findIndex((s) => s.text.length < 3 || !s.risk || !s.control);
      if (i >= 0) return `Paso ${i + 1}: completa qué harás, qué puede pasar y cómo lo evitas.`;
    }
    return null;
  }
  async function loadOptions() {
    if (!navigator.onLine) return;
    try { options = (await api.get(`/api/ast/options?${new URLSearchParams({ site: d.site_id, area: d.address, task: typeLabels().join(' ') })}`)).entries.slice(0, 120); } catch { /* sin opciones extra */ }
  }

  drawer.addEventListener('input', (e) => { if (e.target.id === 'c-find') filterPick(drawer, e.target.value); });
  drawer.addEventListener('change', (e) => {
    if (e.target.closest?.('.pick[data-max]')) {
      const on = $$('.pick input:checked', drawer);
      if (on.length > MAX_CREW) { e.target.checked = false; toast(`Máximo ${MAX_CREW} técnicos por AST: es lo que cabe en la asistencia del formato.`, 'err'); }
      const n = $('#c-max [data-count]', drawer); if (n) n.textContent = String(Math.min(on.length, MAX_CREW));
      return;
    }
    const t = e.target;
    if (t.name === 'type') $('#ag-other-l', drawer).hidden = !vals('type').some((id) => guide.types.find((x) => x.id === id)?.other);
    if (t.matches('[data-risk-on]')) { read(); paint(); }
    if (t.name?.startsWith('k-')) { t.closest('.qa').classList.remove('miss'); read(); mount($('#ag-stop', drawer), stopBox()); }
    if (t.id === 'ag-matrix' && options[Number(t.value)]) {
      read();
      const e2 = options[Number(t.value)];
      if (!d.custom.some((c) => c.label === e2.hazard)) d.custom.push({ custom: true, label: e2.hazard, harm: e2.risk, measures: (e2.controls ?? []).slice(0, 12), code: null });
      if (!d.custom.at(-1).measures.length) d.custom.at(-1).measures = ['Aplicar los controles definidos en la matriz'];
      paint();
    }
  });

  drawer.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (step === 'pick') {
      d.selected = $$('.pick input:checked', drawer).map((i) => i.value);
      if (!d.selected.length) { toast('Elige a las personas de la cuadrilla.', 'err'); return; }
      if (d.selected.length > MAX_CREW) { toast(`Máximo ${MAX_CREW} técnicos por AST.`, 'err'); return; }
      d.index = 0; step = 'sign'; paint();
      return;
    }
    read();
    const p = problem();
    if (p) { toast(p, 'err'); return; }
    // El turno de noche y el clima dejan marcadas sus condiciones del lugar (la primera vez; se pueden desmarcar).
    if (step === 'work' && !d.autoDone) {
      d.autoDone = true;
      const auto = [d.shift === 'noche' ? guide.auto?.night : null, ...d.weather.map((w) => guide.auto?.weather?.[w])].filter((id) => guide.conditions.some((c) => c.id === id));
      d.conditions = [...new Set([...d.conditions, ...auto])];
    }
    if (step === 'work' || step === 'place') sync();
    if (step === 'place') await loadOptions();
    if (step === 'risks') sync();
    step = step === 'steps' ? 'pick' : FORM[FORM.indexOf(step) + 1];
    paint();
  });

  drawer.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act]');
    const act = b?.dataset.act;
    if (!act) return;
    if (act === 'full') { closeDrawer(); openFull(); return; }
    if (act === 'addr-gps') { fillAddress(true); return; }
    if (act === 'back') { read(); step = FORM[FORM.indexOf(step) - 1]; paint(); return; }
    if (act === 'back-info') { step = 'steps'; paint(); return; }
    if (act === 'add-step') { read(); d.steps.push({ text: '', risk: '', control: '', risk_id: null }); d.stepsTouched = true; paint(); $$('[data-st]', drawer).at(-1)?.querySelector('textarea').focus(); return; }
    if (act === 'rm-step') { read(); d.steps.splice(Number(b.dataset.i), 1); d.stepsTouched = true; paint(); return; }
    if (act === 'rm-custom') { read(); d.custom.splice(Number(b.dataset.i), 1); paint(); return; }
    if (act === 'ai') {
      read();
      if (!navigator.onLine) { toast('Sin conexión: la revisión necesita internet. Lo propuesto por la guía ya está cargado.', 'err'); return; }
      await busy(b, async () => {
        try {
          const r = await api.post('/api/ast/guide/assist', { site_id: d.site_id, address: d.address, types: d.types, other: d.other || undefined, conditions: d.conditions, shift: d.shift, weather: d.weather, notes: d.notes || undefined, risks: onRisks().map((x) => x.id) });
          let added = 0;
          for (const id of r.risks) if (!d.risks[id]?.on) { d.risks[id] = { on: true, auto: false, measures: [...riskOf(id).measures], extra: [] }; added += 1; }
          for (const [id, ms] of Object.entries(r.extra_measures ?? {})) {
            const st = d.risks[id];
            if (!st?.on) continue;
            for (const m of ms) if (!st.extra.includes(m)) { st.extra.push(m); st.measures.push(m); added += 1; }
          }
          if (r.source === 'ia' && r.steps?.length && !d.stepsTouched) d.steps = r.steps;
          const known = new Set(d.alerts.map((a) => a.replace(/^✨\s*/, '')));
          d.alerts = [...d.alerts, ...(r.alerts ?? []).filter((a) => !known.has(a)).map((a) => `✨ ${a}`)];
          if (r.source === 'ia') d.ai_used = true;
          if (!d.eppTouched) d.epp = [...new Set([...guide.epp_base, ...onRisks().flatMap((x) => x.epp)])];
          paint();
          toast(added ? `${r.source === 'ia' ? 'La IA' : 'La guía'} agregó ${added} punto(s): revísalos, están marcados.` : 'Revisado: no falta nada por marcar.');
        } catch (err) { showError(err); }
      });
      return;
    }
    if (act === 'clear') pad.clear();
    else if (act === 'back-sign') {
      if (step === 'confirm') { d.index = d.selected.length - 1; step = 'sign'; } else if (d.index > 0) d.index -= 1; else step = 'pick';
      paint();
    } else if (act === 'sign-next') {
      if (pad.isEmpty()) { toast('Falta la firma.', 'err'); return; }
      d.signatures[d.selected[d.index]] = pad.toDataURL();
      if (d.index + 1 >= d.selected.length) step = 'relator'; else d.index += 1;
      paint();
    } else if (act === 'sign-relator' || act === 'skip-relator') {
      if (act === 'sign-relator' && pad.isEmpty()) { toast('Falta la firma o elige Omitir.', 'err'); return; }
      d.relatorSignature = act === 'sign-relator' ? pad.toDataURL() : null;
      step = 'confirm'; paint();
    } else if (act === 'save') {
      await busy(b, async () => {
        try {
          const now = new Date().toISOString();
          const body = {
            id: newId(), site_id: d.site_id, kind: 'ast', topic: typeLabels().join(' + ').slice(0, 200), performed_at: now, relator_signature: d.relatorSignature || undefined,
            attendees: d.selected.map((worker_id) => ({ worker_id, signature: d.signatures[worker_id], signed_at: now })),
            ast: { ai_used: d.ai_used, guide: {
              address: d.address, types: d.types, other: d.other || undefined, conditions: d.conditions, fields: d.fields, shift: d.shift, weather: d.weather, notes: d.notes || undefined, ...(guide.prev ? { prev: d.prev ?? prevNow().on, prev_other: d.prevOther || undefined } : {}),
              risks: [...onRisks().map((r) => ({ id: r.id, measures: d.risks[r.id].measures.filter((m) => r.measures.includes(m)), extra: d.risks[r.id].measures.filter((m) => !r.measures.includes(m)) })), ...d.custom],
              epp: d.epp, checks: d.checks, stop: stopped() ? d.stop : undefined, steps: d.steps,
            } },
            ...gps.fields(),
          };
          const res = await submit('/api/charlas', body, `AST: ${body.topic}`);
          closeDrawer();
          if (res.queued) toast('Sin conexión: la AST quedó en el teléfono y se enviará sola.');
          else toast(res.data.status === 'pendiente_autorizacion' ? (stopped() ? 'AST emitida con el trabajo DETENIDO. Se avisó a supervisión y prevención.' : 'AST emitida: PENDIENTE DE AUTORIZACIÓN. Se avisó a supervisión y prevención.') : 'AST vigente: se puede trabajar con estas medidas.');
          onDone();
        } catch (err) { showError(err); }
      });
    }
  });
  paint();
  fillAddress();
}

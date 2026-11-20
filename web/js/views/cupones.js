// Plataforma → Códigos de descuento: códigos en % o en pesos, mensuales o anuales, y la ventana de bienvenida de prevenzo.cl.
import { $, html, mount, fmtDate } from '../util.js';
import { api } from '../api.js';
import { busy, closeButton, openDrawer, showError, toast } from '../ui.js';
import { confirmDanger } from '../delete.js';

const clp = (n) => `$${Math.round(n || 0).toLocaleString('es-CL')}`;
const DUR = [['1', '1 mes'], ['3', '3 meses'], ['6', '6 meses'], ['12', '12 meses (un año)'], ['', 'Siempre (mientras sea cliente)']];

export async function openCoupons() {
  let d;
  const live = () => d.campaigns.filter((c) => c.state === 'activo').length;
  try { d = await api.get('/api/platform/coupons'); } catch (err) { showError(err); return; }
  const drawer = openDrawer(html`${closeButton}<h3>🏷️ Códigos de descuento</h3>
    <div class="tabs" role="tablist" style="margin-bottom:12px">
      <button class="btn small primary" type="button" data-tab="codes">Mis códigos</button>
      <button class="btn small" type="button" data-tab="new">Crear código</button>
      <button class="btn small" type="button" data-tab="welcome">📣 Avisos de la página ${live() ? html`<span class="pill ok">${live()} activo${live() > 1 ? 's' : ''}</span>` : ''}</button>
    </div><div id="cp-body"></div>`);
  const body = $('#cp-body', drawer);

  const codes = () => mount(body, html`
    <p class="hint">El cliente escribe el código al suscribirse en línea, o tú lo pones en el contrato. No se suma con la promoción de lanzamiento: se aplica el que más ahorra. Al terminar su duración, la mensualidad vuelve sola al precio normal.</p>
    <div class="list">${d.coupons.map((c) => html`<div class="item" style="cursor:default">
      <span><span class="t"><code style="font-size:15px">${c.code}</code> ${c.active ? '' : html`<span class="pill">pausado</span>`}</span><br>
      <span class="m">${c.offer}${c.description ? ` · ${c.description}` : ''}</span><br>
      <span class="m">Usos: ${c.uses}${c.max_uses ? ` de ${c.max_uses}` : ''}${c.valid_until ? ` · vence ${fmtDate(c.valid_until)}` : ''}${c.plans ? ` · planes: ${c.plans.join(', ')}` : ''}</span></span>
      <span class="r"><button class="btn small" type="button" data-copy="${c.code}">Copiar</button> <button class="btn small" type="button" data-toggle="${c.code}" data-on="${c.active ? 0 : 1}">${c.active ? 'Pausar' : 'Activar'}</button>${c.uses ? '' : html` <button class="btn small danger-ghost" type="button" data-delcode="${c.code}">🗑️</button>`}</span></div>`)}
    ${d.coupons.length ? '' : html`<p class="empty">Aún no creas códigos. Ve a “Crear código”.</p>`}</div>`);

  const create = () => {
    mount(body, html`<form class="form" id="cp-f">
      <label>Código (vacío = se genera uno al azar)<input id="cp-code" maxlength="30" placeholder="Ej.: APR2026" style="text-transform:uppercase"></label>
      <label>Para qué es (solo lo ves tú)<input id="cp-desc" maxlength="160" placeholder="Ej.: Feria de seguridad Antofagasta"></label>
      <fieldset style="border:0;padding:0;margin:0"><legend class="hint" style="margin-bottom:4px">Tipo de descuento</legend>
        <label class="chk"><input type="radio" name="cp-kind" value="pct" checked> Porcentaje (%)</label>
        <label class="chk"><input type="radio" name="cp-kind" value="clp"> Monto en pesos ($)</label></fieldset>
      <div class="row2"><label id="cp-pct-l">Descuento %<input id="cp-pct" type="number" min="1" max="100" value="15"></label>
        <label id="cp-clp-l" hidden>Descuento en pesos al mes (sin IVA)<input id="cp-clp" type="number" min="1000" step="500" value="10000"></label>
        <label>Descuento en la implementación %<input id="cp-setup" type="number" min="0" max="100" value="0"></label></div>
      <div class="row2"><label>Aplica a<select id="cp-scope">${Object.entries(d.scopes).map(([k, v]) => html`<option value="${k}">${v}</option>`)}</select></label>
        <label>Duración del descuento<select id="cp-months">${DUR.map(([v, t]) => html`<option value="${v}" ${v === '3' ? 'selected' : ''}>${t}</option>`)}</select></label></div>
      <div class="row2"><label>Máximo de usos (vacío = sin límite)<input id="cp-max" type="number" min="1"></label><label>Válido hasta (opcional)<input id="cp-until" type="date"></label></div>
      <fieldset style="border:0;padding:0;margin:0"><legend class="hint" style="margin-bottom:4px">Planes (ninguno marcado = todos)</legend>
        ${d.plans.map((p) => html`<label class="chk"><input type="checkbox" data-plan="${p.key}"> ${p.name}</label>`)}</fieldset>
      <p class="hint" id="cp-prev"></p>
      <button class="btn primary" type="submit">Crear código</button></form>`);
    const f = $('#cp-f', body);
    const kind = () => f.querySelector('[name=cp-kind]:checked').value;
    const prev = () => {
      $('#cp-pct-l', f).hidden = kind() !== 'pct'; $('#cp-clp-l', f).hidden = kind() !== 'clp';
      const m = $('#cp-months', f).value;
      $('#cp-prev', f).textContent = `Vista previa: ${kind() === 'pct' ? `${$('#cp-pct', f).value}%` : `${clp($('#cp-clp', f).value)}`} de descuento en la mensualidad ${m ? `por ${m === '1' ? '1 mes' : `${m} meses`}` : 'mientras sea cliente'} · ${d.scopes[$('#cp-scope', f).value].toLowerCase()}.`;
    };
    f.addEventListener('input', prev); f.addEventListener('change', prev); prev();
    f.addEventListener('submit', (e) => {
      e.preventDefault();
      busy(f.querySelector('[type=submit]'), async () => {
        try {
          const r = await api.post('/api/platform/coupons', {
            code: $('#cp-code', f).value, description: $('#cp-desc', f).value, kind: kind(), pct: Number($('#cp-pct', f).value || 0), amount_clp: Number($('#cp-clp', f).value || 0),
            setup_pct: Number($('#cp-setup', f).value || 0), billing_scope: $('#cp-scope', f).value, months: $('#cp-months', f).value, max_uses: $('#cp-max', f).value, valid_until: $('#cp-until', f).value || null,
            plans: [...f.querySelectorAll('[data-plan]:checked')].map((x) => x.dataset.plan),
          });
          toast(`Código ${r.code} creado.`);
          d = await api.get('/api/platform/coupons'); tab('codes');
        } catch (err) { showError(err); }
      });
    });
  };

  const STATE = { activo: ['ok', '🟢 Activo'], programado: ['warn', '🗓️ Programado'], terminado: ['', '⏹️ Terminado'], apagado: ['', '⚪ Apagado'] };
  const welcome = () => {
    mount(body, html`
      <p class="hint">Crea los avisos que aparecen como ventana en prevenzo.cl, cada uno con su <b>imagen, textos, beneficio y fechas</b>. Si hay varios activos, se van turnando entre visitantes. Cada aviso entrega un código personal por correo (de un solo uso) y manda recordatorios si no se usa. No se rastrea por IP: el navegador recuerda qué vio.</p>
      <div class="btns" style="margin:8px 0 12px"><button class="btn primary" type="button" id="cm-new">+ Nuevo aviso</button></div>
      <div class="list">${d.campaigns.map((c) => html`<div class="item" style="cursor:default;align-items:flex-start;gap:12px">
        <span style="width:84px;height:56px;border-radius:8px;flex:none;overflow:hidden;background:#0f2a4a;display:grid;place-items:center;color:#fff;font-size:22px">${c.has_image ? html`<img src="/api/public/site/welcome/${c.id}/img?v=${encodeURIComponent(c.updated_at ?? c.created_at)}" alt="" style="width:100%;height:100%;object-fit:cover">` : '👷'}</span>
        <span style="flex:1"><span class="t">${c.name}</span> <span class="pill ${STATE[c.state][0]}">${STATE[c.state][1]}</span><br>
          <span class="m">${c.title}</span><br>
          <span class="m">🏷️ ${c.offer}${c.starts_on || c.ends_on ? ` · ${c.starts_on ? `desde ${fmtDate(c.starts_on)}` : ''} ${c.ends_on ? `hasta ${fmtDate(c.ends_on)}` : ''}` : ''}</span><br>
          <span class="m">📬 ${c.stats.emails} pidieron · ✅ ${c.stats.used} usaron · 🚫 ${c.stats.unsub} de baja</span></span>
        <span class="r" style="display:flex;flex-direction:column;gap:4px">
          <button class="btn small" type="button" data-edit="${c.id}">Editar</button>
          <button class="btn small" type="button" data-onoff="${c.id}" data-on="${c.active ? 0 : 1}">${c.active ? 'Apagar' : 'Encender'}</button>
          <a class="btn small" href="https://prevenzo.cl/?aviso=${c.id}&vista=${c.preview_token}" target="_blank" rel="noopener">Vista previa</a>
          <button class="btn small" type="button" data-dup="${c.id}">Duplicar</button>
          <button class="btn small" type="button" data-del="${c.id}">Eliminar</button></span></div>`)}
      ${d.campaigns.length ? '' : html`<p class="empty">Aún no hay avisos. Crea el primero con “+ Nuevo aviso”.</p>`}</div>
      ${d.welcome_recent?.length ? html`<h4>Últimos códigos pedidos</h4><div class="list">${d.welcome_recent.map((c) => html`<div class="item" style="cursor:default"><span><span class="t">${c.email}</span><br><span class="m"><code>${c.code}</code> · ${c.campaign_name ?? ''} · ${fmtDate(c.created_at.slice(0, 10))} · ${c.uses ? '✅ usado' : `sin usar · ${c.reminders} recordatorio(s)`}</span></span></div>`)}</div>` : ''}`);
  };

  const editor = async (id) => {
    let w;
    try { w = id ? await api.get(`/api/platform/campaigns/${id}`) : { ...d.defaults, name: 'Nuevo aviso', active: false, starts_on: null, ends_on: null, image: null }; } catch (err) { showError(err); return; }
    mount(body, html`<button class="btn small" type="button" data-tab="welcome">← Volver a los avisos</button>
      <form class="form" id="wl-f" style="margin-top:10px">
        <label>Nombre del aviso (solo lo ves tú)<input id="wl-name" maxlength="80" required value="${w.name}" placeholder="Ej.: Mes de la seguridad"></label>
        <label class="chk"><input type="checkbox" id="wl-on" ${w.active ? 'checked' : ''}> Encendido (se muestra en prevenzo.cl dentro de sus fechas)</label>
        <div class="row2"><label>Desde (opcional)<input id="wl-from" type="date" value="${w.starts_on ?? ''}"></label><label>Hasta (opcional)<input id="wl-to" type="date" value="${w.ends_on ?? ''}"></label></div>
        <label>Para quién<select id="wl-aud"><option value="todos" ${(w.audience ?? 'todos') === 'todos' ? 'selected' : ''}>Empresas y asesores (con pestañas)</option><option value="empresa" ${w.audience === 'empresa' ? 'selected' : ''}>Solo empresas</option><option value="asesor" ${w.audience === 'asesor' ? 'selected' : ''}>Solo asesores (APR)</option></select></label>
        <h4 style="margin:6px 0 0">🖼️ Imagen</h4>
        <p class="hint">Sube tu propia foto o gráfica (JPG, PNG o WebP). Se le agrega movimiento, el cupón y los emojis. Sin imagen, se usa la escena animada de faena.</p>
        <div id="wl-img">${w.image ? html`<img src="${w.image}" alt="" style="max-width:100%;max-height:180px;border-radius:10px;display:block;margin-bottom:6px"><button class="btn small" type="button" id="wl-rmimg">Quitar imagen</button>` : ''}</div>
        <input type="file" id="wl-file" accept="image/jpeg,image/png,image/webp">
        <h4 style="margin:6px 0 0">🏗️ Texto para empresas</h4>
        <label>Título<input id="wl-title" maxlength="80" value="${w.title}"></label>
        <label>Texto<textarea id="wl-text" rows="3" maxlength="400">${w.text}</textarea></label>
        <h4 style="margin:6px 0 0">🦺 Texto para asesores (APR)</h4>
        <label>Título<input id="wl-title-a" maxlength="80" value="${w.title_asesor ?? ''}"></label>
        <label>Texto<textarea id="wl-text-a" rows="3" maxlength="400">${w.text_asesor ?? ''}</textarea></label>
        <h4 style="margin:6px 0 0">🏷️ Beneficio del código</h4>
        <div class="row2"><label>Tipo<select id="wl-kind"><option value="pct" ${w.kind === 'pct' ? 'selected' : ''}>Porcentaje (%)</option><option value="clp" ${w.kind === 'clp' ? 'selected' : ''}>Monto en pesos ($)</option></select></label>
          <label>Valor (% o $ al mes sin IVA)<input id="wl-val" type="number" min="1" value="${w.kind === 'clp' ? w.amount_clp : w.pct}"></label></div>
        <div class="row2"><label>Duración<select id="wl-months">${DUR.map(([v, t]) => html`<option value="${v}" ${String(w.months ?? '') === v ? 'selected' : ''}>${t}</option>`)}</select></label>
          <label>El código vence a los (días)<input id="wl-days" type="number" min="1" max="365" value="${w.valid_days}"></label></div>
        <h4 style="margin:6px 0 0">⏱️ Tiempos</h4>
        <div class="row2"><label>Aparece después de (segundos)<input id="wl-delay" type="number" min="0" max="120" value="${w.delay_seconds}"></label>
          <label>Volver a avisar cada (días)<input id="wl-reshow" type="number" min="1" max="60" value="${w.reshow_days}"></label></div>
        <label>Recordatorios por correo (días después de pedirlo, separados por coma)<input id="wl-rem" value="${(w.reminder_days ?? []).join(', ')}"></label>
        <div class="btns"><button class="btn primary" type="submit">Guardar aviso</button></div></form>`);
    const f = $('#wl-f', body);
    let image; // undefined = sin cambio, null = quitar
    $('#wl-rmimg', f)?.addEventListener('click', () => { image = null; mount($('#wl-img', f), html`<p class="hint">La imagen se quitará al guardar.</p>`); });
    $('#wl-file', f).addEventListener('change', async (e) => {
      const file = e.target.files[0]; if (!file) return;
      try { image = await shrink(file); } catch { toast('No se pudo leer la imagen.'); return; }
      mount($('#wl-img', f), html`<img src="${image}" alt="" style="max-width:100%;max-height:180px;border-radius:10px">`);
    });
    f.addEventListener('submit', (e) => {
      e.preventDefault();
      busy(f.querySelector('[type=submit]'), async () => {
        try {
          const kind = $('#wl-kind', f).value; const val = Number($('#wl-val', f).value || 0);
          const payload = {
            name: $('#wl-name', f).value, active: $('#wl-on', f).checked, starts_on: $('#wl-from', f).value || null, ends_on: $('#wl-to', f).value || null, audience: $('#wl-aud', f).value,
            title: $('#wl-title', f).value, text: $('#wl-text', f).value, title_asesor: $('#wl-title-a', f).value, text_asesor: $('#wl-text-a', f).value,
            kind, pct: kind === 'pct' ? val : 0, amount_clp: kind === 'clp' ? val : 0, months: $('#wl-months', f).value, valid_days: $('#wl-days', f).value,
            reminder_days: $('#wl-rem', f).value, reshow_days: $('#wl-reshow', f).value, delay_seconds: $('#wl-delay', f).value, ...(image !== undefined ? { image } : {}),
          };
          if (id) await api.put(`/api/platform/campaigns/${id}`, payload); else await api.post('/api/platform/campaigns', payload);
          toast('Aviso guardado: prevenzo.cl se actualiza sola.');
          d = await api.get('/api/platform/coupons'); tab('welcome');
        } catch (err) { showError(err); }
      });
    });
  };

  const tab = (t) => {
    for (const b of drawer.querySelectorAll('[data-tab]')) b.classList.toggle('primary', b.dataset.tab === t);
    ({ codes, new: create, welcome })[t]();
  };
  drawer.addEventListener('click', async (e) => {
    const t = e.target.closest('[data-tab]'); if (t) { tab(t.dataset.tab); return; }
    if (e.target.dataset.copy) { await navigator.clipboard?.writeText(e.target.dataset.copy).catch(() => {}); toast('Código copiado.'); }
    const ds = e.target.dataset;
    if (ds.edit) { editor(ds.edit); return; }
    if (e.target.id === 'cm-new') { editor(null); return; }
    try {
      if (ds.onoff) { await api.put(`/api/platform/campaigns/${ds.onoff}`, { active: ds.on === '1' }); toast(ds.on === '1' ? 'Aviso encendido.' : 'Aviso apagado.'); }
      else if (ds.delcode) {
        if (!(await confirmDanger({ title: `¿Eliminar el código ${ds.delcode}?`, note: 'Nadie lo ha usado todavía. Si alguien lo tiene anotado, dejará de funcionar.', confirmLabel: 'Eliminar' }))) return;
        await api.del(`/api/platform/coupons/${ds.delcode}`); toast('Código eliminado.'); d = await api.get('/api/platform/coupons'); codes(); return;
      } else if (ds.dup) { await api.post('/api/platform/campaigns', { copy_from: ds.dup }); toast('Aviso duplicado (queda apagado para que lo edites).'); }
      else if (ds.del) {
        if (!(await confirmDanger({ title: '¿Eliminar este aviso?', text: d.campaigns.find((c) => c.id === ds.del)?.name, note: 'Si ya entregó códigos, solo se apaga y esos códigos siguen sirviendo.', confirmLabel: 'Eliminar' }))) return;
        const r = await api.del(`/api/platform/campaigns/${ds.del}`); toast(r.archived ? 'El aviso ya entregó códigos: quedó apagado.' : 'Aviso eliminado.');
      }
      if (ds.onoff || ds.dup || ds.del) { d = await api.get('/api/platform/coupons'); tab('welcome'); return; }
    } catch (err) { showError(err); return; }
    if (e.target.dataset.toggle) {
      try { await api.put(`/api/platform/coupons/${e.target.dataset.toggle}`, { only_active: e.target.dataset.on === '1' }); d = await api.get('/api/platform/coupons'); codes(); } catch (err) { showError(err); }
    }
  });
  tab('codes');
}

// Achica la foto a 1200 px de ancho en JPEG (pesa poco y carga rápido en la página).
function shrink(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, 1200 / img.width);
      const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(img.src);
      resolve(c.toDataURL('image/jpeg', 0.82));
    };
    img.onerror = reject;
    img.src = URL.createObjectURL(file);
  });
}

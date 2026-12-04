// Formularios interactivos en toda la app, sin tocar cada vista:
// - Los campos de archivo se ven como zona para arrastrar o tocar, con vista previa de lo elegido.
// - Los campos obligatorios se marcan con * y el avance del formulario se ve abajo ("3 de 5 listos").
// - Los textos largos crecen solos y muestran cuántos caracteres quedan.
// - Un elemento con data-dz-for="id-del-input" sirve como zona para soltar archivos de ese input.

const kb = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const kindIcon = (f) => (/^image\//.test(f.type) ? '🖼️' : /pdf/.test(f.type) || /\.pdf$/i.test(f.name) ? '📄' : /sheet|xlsx|csv/i.test(f.type + f.name) ? '📊' : /word|docx/i.test(f.type + f.name) ? '📝' : '📎');

function acceptText(input) {
  const a = (input.accept || '').toLowerCase();
  if (!a) return 'Cualquier archivo';
  const parts = [];
  if (/pdf/.test(a)) parts.push('PDF');
  if (/image/.test(a)) parts.push('foto');
  if (/xlsx|sheet/.test(a)) parts.push('Excel');
  if (/csv/.test(a)) parts.push('CSV');
  if (/docx|word/.test(a)) parts.push('Word');
  if (/png|jpe?g|webp/.test(a) && !parts.includes('foto')) parts.push('imagen');
  return parts.join(', ') || a;
}

function setFiles(input, files) {
  try {
    const dt = new DataTransfer();
    [...files].forEach((f) => dt.items.add(f));
    input.files = dt.files;
  } catch { return; }
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

function bindDrop(zone, input) {
  const on = (e) => { e.preventDefault(); zone.classList.add('dz-over'); };
  const off = () => zone.classList.remove('dz-over');
  zone.addEventListener('dragenter', on);
  zone.addEventListener('dragover', on);
  zone.addEventListener('dragleave', off);
  zone.addEventListener('drop', (e) => {
    e.preventDefault(); off();
    if (!e.dataTransfer?.files?.length) return;
    setFiles(input, input.multiple ? e.dataTransfer.files : [e.dataTransfer.files[0]]);
  });
}

function renderPreview(input, box) {
  const files = [...(input.files ?? [])];
  box.innerHTML = '';
  box.hidden = !files.length;
  for (const f of files.slice(0, 8)) {
    const chip = document.createElement('span');
    chip.className = 'dz-chip';
    if (/^image\//.test(f.type)) {
      const img = document.createElement('img');
      img.alt = '';
      img.src = URL.createObjectURL(f);
      img.onload = () => URL.revokeObjectURL(img.src);
      chip.append(img);
    } else {
      const i = document.createElement('i'); i.textContent = kindIcon(f); chip.append(i);
    }
    const t = document.createElement('span');
    t.innerHTML = '<b></b><small></small>';
    t.querySelector('b').textContent = f.name;
    t.querySelector('small').textContent = kb(f.size);
    chip.append(t);
    box.append(chip);
  }
  if (files.length > 8) { const m = document.createElement('span'); m.className = 'dz-more'; m.textContent = `y ${files.length - 8} más`; box.append(m); }
}

function enhanceFile(input) {
  input.dataset.fx = '1';
  // Inputs escondidos dentro de un botón (label.btn) o con diseño propio: se dejan como están.
  if (input.hidden || input.classList.contains('sr') || input.closest('label.btn, .pl-card, .pz-field')) return;
  const host = input.closest('label') ?? input.parentElement;
  const zone = document.createElement('div');
  zone.className = 'dz';
  zone.innerHTML = `<span class="dz-ic" aria-hidden="true">${input.capture ? '📷' : '⬆️'}</span><span class="dz-t"><b>${input.capture ? 'Toca para tomar o elegir una foto' : 'Arrastra aquí o toca para elegir'}</b><small></small></span>`;
  zone.querySelector('small').textContent = `${acceptText(input)}${input.multiple ? ' · puedes elegir varios' : ''}`;
  const preview = document.createElement('div');
  preview.className = 'dz-files';
  preview.hidden = true;
  input.classList.add('dz-input');
  input.after(zone, preview);
  zone.addEventListener('click', (e) => { if (host.tagName !== 'LABEL') { e.preventDefault(); input.click(); } });
  bindDrop(zone, input);
  input.addEventListener('change', () => { renderPreview(input, preview); zone.classList.toggle('dz-has', Boolean(input.files?.length)); });
}

function enhanceDropTargets(root) {
  root.querySelectorAll('[data-dz-for]:not([data-fx])').forEach((zone) => {
    zone.dataset.fx = '1';
    const input = document.getElementById(zone.dataset.dzFor);
    if (!input) return;
    bindDrop(zone, input);
    zone.addEventListener('click', () => input.click());
  });
}

function enhanceTextarea(t) {
  t.dataset.fx = '1';
  const grow = () => { t.style.height = 'auto'; t.style.height = `${Math.min(t.scrollHeight + 2, 420)}px`; };
  t.addEventListener('input', grow);
  requestAnimationFrame(grow);
  const max = Number(t.getAttribute('maxlength'));
  // Solo bajo un rótulo: en filas flex (p. ej. los pasos de la AST guiada) el contador aplastaría el campo.
  if (max >= 120 && t.parentElement?.tagName === 'LABEL') {
    const c = document.createElement('small');
    c.className = 'fx-count';
    const paint = () => { const left = max - t.value.length; c.textContent = `${left} caracteres disponibles`; c.classList.toggle('low', left < max * 0.1); };
    t.addEventListener('input', paint); paint();
    t.after(c);
  }
}

function markRequired(form) {
  form.querySelectorAll('input[required], select[required], textarea[required]').forEach((el) => {
    const label = el.closest('label') ?? (el.id ? form.querySelector(`label[for="${CSS.escape(el.id)}"]`) : null);
    if (!label || label.querySelector('.req')) return;
    const star = document.createElement('span');
    star.className = 'req'; star.textContent = '*'; star.setAttribute('aria-hidden', 'true');
    // El texto del rótulo y el * van juntos en una sola línea (los label son columnas flex).
    const first = [...label.childNodes].find((n) => n.nodeType === 3 && n.textContent.trim());
    if (first) {
      const wrap = document.createElement('span');
      wrap.className = 'lbl';
      first.replaceWith(wrap);
      wrap.append(first, star);
    } else label.prepend(star);
  });
}

function filled(el) {
  if (el.type === 'file') return Boolean(el.files?.length);
  if (el.type === 'checkbox' || el.type === 'radio') return el.form ? [...el.form.querySelectorAll(`[name="${CSS.escape(el.name)}"]`)].some((x) => x.checked) || el.checked : el.checked;
  return String(el.value ?? '').trim() !== '';
}

function addProgress(form) {
  const req = () => [...form.querySelectorAll('input[required], select[required], textarea[required]')].filter((el) => !el.disabled && el.offsetParent !== null);
  if (req().length < 3) return;
  const bar = document.createElement('div');
  bar.className = 'fx-prog';
  bar.innerHTML = '<span class="fx-prog-bar"><i></i></span><small></small>';
  const submit = form.querySelector('button[type="submit"], button:not([type])');
  if (submit) submit.before(bar); else form.append(bar);
  const paint = () => {
    const list = req(); const done = list.filter(filled).length;
    bar.querySelector('i').style.width = `${list.length ? (done / list.length) * 100 : 100}%`;
    bar.querySelector('small').textContent = done === list.length ? '✓ Todo listo para guardar' : `${done} de ${list.length} campos obligatorios listos`;
    bar.classList.toggle('done', done === list.length);
  };
  form.addEventListener('input', paint);
  form.addEventListener('change', paint);
  paint();
}

export function enhance(root = document) {
  root.querySelectorAll('input[type="file"]:not([data-fx])').forEach(enhanceFile);
  root.querySelectorAll('textarea:not([data-fx])').forEach(enhanceTextarea);
  enhanceDropTargets(root);
  root.querySelectorAll('form.form:not([data-fx])').forEach((f) => { f.dataset.fx = '1'; markRequired(f); addProgress(f); });
}

let queued = false;
export function startFormFx() {
  enhance();
  new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; enhance(); });
  }).observe(document.body, { childList: true, subtree: true });
}

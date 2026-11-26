// Dictado por voz: un botón «Dictar» bajo cada campo de texto largo. Lo que se dice queda escrito en el campo.
// Usa el reconocimiento de voz del propio navegador (Chrome en Android, Safari en iPhone); necesita internet y permiso
// de micrófono. Donde el navegador no lo ofrece, el botón no aparece y se puede usar el micrófono del teclado.
import { toast } from './ui.js';

const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const MIC = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11.500a6.500 6.500 0 0 0 13 0"/><path d="M12 18v3"/></svg>'.replace(/\.500/g, '.5');
const FIELDS = 'textarea:not([readonly]):not([disabled]):not([data-dc]), input[data-dictate]:not([data-dc])';
const ERR = {
  'not-allowed': 'Permite el uso del micrófono para dictar (ajustes del navegador para este sitio).',
  'service-not-allowed': 'El dictado no está permitido en este navegador. Usa el micrófono del teclado.',
  'no-speech': 'No se escuchó nada. Toca Dictar e inténtalo de nuevo.',
  'audio-capture': 'No se encontró un micrófono.',
  network: 'El dictado necesita internet. Sin señal, usa el micrófono del teclado o escribe.',
};
let active = null; // { rec, field, btn }

const join = (base, said) => {
  const s = said.trim();
  if (!s) return base;
  const b = base.replace(/\s+$/, '');
  // Mayúscula al partir o después de un punto; un espacio entre lo que había y lo dictado.
  const cap = !b || /[.!?]$/.test(b) ? s.charAt(0).toUpperCase() + s.slice(1) : s;
  return b ? `${b} ${cap}` : cap;
};
const setLabel = (btn, on) => {
  btn.classList.toggle('on', on);
  btn.setAttribute('aria-pressed', String(on));
  btn.lastChild.textContent = on ? 'Escuchando… toca para terminar' : 'Dictar';
};
function stop() {
  if (!active) return;
  const a = active;
  active = null;
  try { a.rec.stop(); } catch { /* ya terminó */ }
  setLabel(a.btn, false);
}

function start(field, btn) {
  const rec = new SR();
  rec.lang = 'es-CL';
  rec.interimResults = true;
  rec.continuous = false;
  rec.maxAlternatives = 1;
  const base = field.value;
  const max = field.maxLength > 0 ? field.maxLength : Infinity;
  const me = { rec, field, btn };
  rec.onresult = (e) => {
    let said = '';
    for (const r of e.results) said += r[0].transcript;
    field.value = join(base, said).slice(0, max);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  };
  rec.onerror = (e) => { if (e.error !== 'aborted') toast(ERR[e.error] ?? 'No se pudo dictar. Inténtalo de nuevo o escribe.', 'err'); };
  rec.onend = () => {
    if (active === me) active = null;
    setLabel(btn, false);
    if (field.value !== base) field.dispatchEvent(new Event('change', { bubbles: true }));
  };
  active = me;
  setLabel(btn, true);
  try { rec.start(); } catch { active = null; setLabel(btn, false); toast('No se pudo iniciar el dictado.', 'err'); }
}

function decorate() {
  for (const f of document.querySelectorAll(FIELDS)) {
    f.dataset.dc = '1';
    if (f.closest('[data-no-dictate]')) continue;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'dict-btn';
    b.setAttribute('aria-pressed', 'false');
    b.innerHTML = `${MIC}<span>Dictar</span>`;
    b.addEventListener('click', (e) => {
      e.preventDefault(); // dentro de un <label> no debe volver a hacer clic en el campo
      const mine = active?.btn === b;
      stop();
      if (!mine) start(f, b);
    });
    f.insertAdjacentElement('afterend', b);
  }
}

export function initDictation() {
  if (!SR) return;
  let queued = false;
  new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; if (active && !active.field.isConnected) stop(); decorate(); });
  }).observe(document.body, { childList: true, subtree: true });
  decorate();
}

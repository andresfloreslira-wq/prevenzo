// Mapa de riesgos (plano): biblioteca de señalética, dibujo del plano en SVG, plantillas y reglas de ubicación.
// Módulo puro (sin DOM): lo usan el editor del navegador, la impresión del servidor y las pruebas.
// Señales propias dibujadas a mano siguiendo los colores y formas de NCh 1411 / ISO 7010:
// obligación = círculo azul, prohibición = círculo rojo con barra, advertencia = triángulo amarillo,
// emergencia/evacuación = cuadrado verde, equipos contra incendio = cuadrado rojo.

export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const r1 = (n) => Math.round(n * 10) / 10;

// ───────────── Colores normalizados ─────────────
export const SIGN_COLORS = { blue: '#1d5fa8', red: '#c8102e', yellow: '#f6c200', green: '#00843d', black: '#111111', white: '#ffffff' };
const C = SIGN_COLORS;

export const SIGN_CATS = {
  obligacion: { label: 'Obligación', hint: 'Círculo azul: uso obligatorio' },
  prohibicion: { label: 'Prohibición', hint: 'Círculo rojo con barra: prohibido' },
  advertencia: { label: 'Advertencia', hint: 'Triángulo amarillo: peligro' },
  emergencia: { label: 'Emergencia y evacuación', hint: 'Cuadrado verde: salvamento' },
  incendio: { label: 'Equipos contra incendio', hint: 'Cuadrado rojo: equipos de incendio' },
};

// ───────────── Pictogramas (caja 0..100; f = color de la figura, b = color de fondo) ─────────────
const st = (f, w = 9) => `fill="none" stroke="${f}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"`;
const flame = (f, b, inner = true) => `<path d="M50 4c14 18 27 30 27 49a27 27 0 0 1-54 0c0-13 8-21 12-31 4 10 8 14 14 16 0-14-4-22 1-34z" fill="${f}"/>${inner ? `<path d="M50 50c7 9 11 13 11 20a11 11 0 0 1-22 0c0-7 4-11 11-20z" fill="${b}"/>` : ''}`;
const hand = (f) => `<g fill="${f}"><rect x="26" y="22" width="11" height="38" rx="5.5"/><rect x="39" y="12" width="11" height="46" rx="5.5"/><rect x="52" y="14" width="11" height="44" rx="5.5"/><rect x="65" y="24" width="10" height="36" rx="5"/>
  <path d="M26 46h49v18c0 12-8 18-19 18H44c-12 0-18-8-18-18z"/><path d="M28 58 14 40c-3-4-10-1-7 5l15 25z"/></g>`;
const person = (f, x = 50, y = 0) => `<g transform="translate(${x - 50} ${y})"><circle cx="50" cy="13" r="10" fill="${f}"/><path d="M50 30v30" ${st(f, 15)}/><path d="M48 33 35 54M52 33l13 21" ${st(f, 8)}/><path d="M47 60l-6 32M53 60l6 32" ${st(f, 10)}/></g>`;
const runner = (f) => `<circle cx="64" cy="13" r="10" fill="${f}"/><path d="M57 31 45 57" ${st(f, 13)}/><path d="M56 33l13 12 12-3M55 33l-15 4-9 12" ${st(f, 8)}/><path d="M45 57l17 11-2 22M45 57l-9 17-19 5" ${st(f, 10)}/>`;
const cross = (f, cx = 50, cy = 50, s = 1) => `<path transform="translate(${cx} ${cy}) scale(${s})" d="M-10-30h20v20h20v20h-20v20h-20v-20h-20v-20h20z" fill="${f}"/>`;
const handset = (f) => `<path d="M24 14c-6 0-12 6-12 14 0 34 26 60 60 60 8 0 14-6 14-12v-10l-18-8-8 8C48 62 38 52 34 40l8-8-8-18z" fill="${f}"/>`;
const drop = (f, x, y, s = 1) => `<path transform="translate(${x} ${y}) scale(${s})" d="M0-12C-4-4-7 0-7 4a7 7 0 0 0 14 0c0-4-3-8-7-16z" fill="${f}"/>`;
const arrowR = (f, x, y, len = 44, h = 22) => `<path d="M${x} ${y - h * 0.22}h${len - h * 0.8}v${-h * 0.28}l${h * 0.8} ${h * 0.5}-${h * 0.8} ${h * 0.5}v${-h * 0.28}H${x}z" fill="${f}"/>`;
function sector(cx, cy, r0, r1x, a0, a1) {
  const p = (r, a) => `${r1(cx + r * Math.cos(a))} ${r1(cy + r * Math.sin(a))}`;
  return `M${p(r0, a0)}L${p(r1x, a0)}A${r1x} ${r1x} 0 0 1 ${p(r1x, a1)}L${p(r0, a1)}A${r0} ${r0} 0 0 0 ${p(r0, a0)}z`;
}

const PIC = {
  // Obligación (figura blanca)
  casco: (f, b) => `<path d="M14 68C14 40 30 22 50 22s36 18 36 46z" fill="${f}"/><rect x="6" y="66" width="88" height="11" rx="5.5" fill="${f}"/><path d="M42 26v38M58 26v38" stroke="${b}" stroke-width="3.5"/>`,
  guantes: (f, b) => `${hand(f)}<rect x="28" y="80" width="44" height="14" rx="2" fill="${f}"/><path d="M28 83h44" stroke="${b}" stroke-width="3"/>`,
  lentes: (f, b) => `<path d="M8 38h84v16c0 11-9 18-20 18-11 0-14-9-22-9s-11 9-22 9C17 72 8 65 8 54z" fill="${f}"/><path d="M17 45h26v8c0 6-4 10-10 10h-6c-6 0-10-4-10-10zM57 45h26v8c0 6-4 10-10 10h-6c-6 0-10-4-10-10z" fill="${b}"/><path d="M8 46H1M92 46h7" ${st(f, 6)}/>`,
  auditivo: (f, b) => `<circle cx="50" cy="54" r="23" fill="${f}"/><rect x="42" y="72" width="16" height="22" fill="${f}"/><path d="M20 52C20 14 80 14 80 52" ${st(f, 7)}/><rect x="9" y="38" width="20" height="34" rx="9" fill="${f}" stroke="${b}" stroke-width="3.5"/><rect x="71" y="38" width="20" height="34" rx="9" fill="${f}" stroke="${b}" stroke-width="3.5"/>`,
  calzado: (f, b) => `<path d="M24 8h28v46l24 9c10 4 16 10 16 19v8H20V58c0-5 2-8 4-10z" fill="${f}"/><path d="M20 80h72M58 64c8 3 14 8 16 15" stroke="${b}" stroke-width="3.5" fill="none"/><path d="M30 26h18M30 36h18" stroke="${b}" stroke-width="3"/>`,
  arnes: (f, b) => `<circle cx="46" cy="14" r="10" fill="${f}"/><rect x="33" y="27" width="26" height="38" rx="6" fill="${f}"/><path d="M33 31 22 54M59 31l11 23" ${st(f, 8)}/><path d="M40 64l-4 30M52 64l4 30" ${st(f, 10)}/>
    <path d="M35 30l22 30M57 30 35 60M33 58h26" stroke="${b}" stroke-width="3.5" fill="none"/><path d="M57 30C66 20 72 14 78 8" ${st(f, 4)}/><circle cx="82" cy="6" r="5" fill="none" stroke="${f}" stroke-width="3.5"/>`,
  mascarilla: (f, b) => `<circle cx="50" cy="42" r="28" fill="${f}"/><rect x="40" y="66" width="20" height="28" fill="${f}"/><path d="M28 48c14-8 30-8 44 0v10c-6 14-38 14-44 0z" fill="${b}"/><circle cx="30" cy="62" r="9" fill="${f}" stroke="${b}" stroke-width="3"/><circle cx="70" cy="62" r="9" fill="${f}" stroke="${b}" stroke-width="3"/>`,
  soldador: (f, b) => `<path d="M24 14h52a7 7 0 0 1 7 7v40c0 18-15 29-33 31-18-2-33-13-33-31V21a7 7 0 0 1 7-7z" fill="${f}"/><rect x="31" y="36" width="38" height="14" rx="2" fill="${b}"/><path d="M76 88l8 6M84 82l10 2M70 94l2 6" ${st(f, 3.5)}/>`,
  chaleco: (f, b) => `<path d="M27 8h13l10 20 10-20h13l15 15v67H12V23z" fill="${f}"/><path d="M12 58h76M12 72h76M33 10v48M67 10v48" stroke="${b}" stroke-width="5"/><path d="M50 28v62" stroke="${b}" stroke-width="2.5"/>`,
  manos: (f) => `<path d="M10 12h44a12 12 0 0 1 12 12v8H54v-6H10z" fill="${f}"/>${drop(f, 60, 46)}${drop(f, 60, 64, 0.8)}<path d="M8 76c10-12 25-14 38-7 4 2 4 2 8 0 13-7 28-5 38 7l-7 14c-11-7-21-7-33 0-12-7-22-7-33 0z" fill="${f}"/>`,
  bloqueo: (f, b) => `<path d="M33 46V32a17 17 0 0 1 34 0v14" ${st(f, 9)}/><rect x="22" y="44" width="56" height="44" rx="7" fill="${f}"/><circle cx="50" cy="61" r="6" fill="${b}"/><rect x="47" y="63" width="6" height="14" fill="${b}"/>`,
  facial: (f) => `<circle cx="50" cy="56" r="21" fill="${f}"/><rect x="22" y="12" width="56" height="10" rx="4" fill="${f}"/><path d="M24 22h52v42c0 16-12 26-26 26S24 80 24 64z" fill="none" stroke="${f}" stroke-width="5"/>`,
  // Prohibición (figura negra)
  fumar: (f) => `<rect x="10" y="54" width="58" height="13" fill="${f}"/><rect x="72" y="54" width="12" height="13" fill="${f}"/><path d="M78 46c-8-8 6-13-2-22-4-5 2-10 2-16" ${st(f, 4.5)}/>`,
  pasar: (f) => `<circle cx="40" cy="13" r="10" fill="${f}"/><path d="M40 30v30" ${st(f, 15)}/><path d="M38 33 26 54M42 33l18-12" ${st(f, 8)}/><path d="M37 60l-6 32M43 60l6 32" ${st(f, 10)}/><g transform="translate(52 -4) scale(.36)">${hand(f)}</g>`,
  fuego: (f, b) => `<g transform="translate(14 0) scale(.72)">${flame(f, b)}</g><rect x="46" y="60" width="8" height="36" rx="2" fill="${f}"/>`,
  celular: (f, b) => `<rect x="31" y="8" width="38" height="84" rx="7" fill="${f}"/><rect x="36" y="18" width="28" height="54" fill="${b}"/><circle cx="50" cy="82" r="4.5" fill="${b}"/>`,
  agua: (f, b) => `<path d="M6 30 32 12l16 22-26 18z" fill="${f}"/><path d="M42 42c10 4 16 10 20 20M34 50c6 4 10 10 12 18" ${st(f, 4.5)}/><g transform="translate(52 52) scale(.46)">${flame(f, b, false)}</g>`,
  peatones: (f) => `<circle cx="54" cy="13" r="10" fill="${f}"/><path d="M52 30l-4 30" ${st(f, 14)}/><path d="M51 34l-14 18M53 34l13 16" ${st(f, 8)}/><path d="M48 60l-14 32M48 60l14 30" ${st(f, 10)}/>`,
  comer: (f) => `<path d="M14 40h38v26a15 15 0 0 1-15 15h-8a15 15 0 0 1-15-15z" fill="${f}"/><path d="M52 47h4a9 9 0 0 1 0 18h-4" ${st(f, 5)}/><path d="M26 32c-4-6 4-8 0-14M38 32c-4-6 4-8 0-14" ${st(f, 3.5)}/><path d="M76 12v22M69 12v16a7 7 0 0 0 14 0V12M76 34v54" ${st(f, 5)}/>`,
  tocar: (f) => hand(f),
  // Advertencia (figura negra)
  electrico: (f) => `<path d="M60 2 26 54h20L34 98l40-58H54L68 2z" fill="${f}"/>`,
  carga: (f) => `<path d="M50 0v16" ${st(f, 5)}/><path d="M50 16v16a10 10 0 1 1-10 10" ${st(f, 6.5)}/><path d="M50 50 22 68M50 50l28 18" ${st(f, 4)}/><rect x="14" y="68" width="72" height="28" fill="${f}"/>`,
  resbaladizo: (f) => `<circle cx="26" cy="24" r="10" fill="${f}"/><path d="M36 38l18 22" ${st(f, 13)}/><path d="M38 40 18 46M42 42l20-14" ${st(f, 7)}/><path d="M54 60l22-6 14-12M54 60l12 18" ${st(f, 9)}/><path d="M6 94h88M60 88l10-6M74 90l10-6" ${st(f, 4)}/>`,
  caida_nivel: (f) => `<path d="M2 28h42v10H2z" fill="${f}"/><path d="M44 38v60" ${st(f, 3)}/><circle cx="74" cy="82" r="9" fill="${f}"/><path d="M60 46l10 22" ${st(f, 13)}/><path d="M60 46 54 26M60 46l12-14" ${st(f, 9)}/><path d="M66 58 50 64M68 60l16-6" ${st(f, 7)}/><path d="M86 30l8-8M88 44l10-4" ${st(f, 3.5)}/>`,
  montacargas: (f, b) => `<rect x="70" y="6" width="7" height="78" fill="${f}"/><rect x="77" y="76" width="22" height="7" fill="${f}"/><path d="M6 52h36l8-30h14v62H6z" fill="${f}"/><path d="M46 48l6-20h8v20z" fill="${b}"/><circle cx="20" cy="86" r="11" fill="${f}" stroke="${b}" stroke-width="3.5"/><circle cx="54" cy="86" r="11" fill="${f}" stroke="${b}" stroke-width="3.5"/>`,
  toxico: (f, b) => `<path d="M14 70l72 26M86 70 14 96" ${st(f, 9)}/><path d="M50 4C29 4 17 16 17 34c0 10 6 17 12 21v12h42V55c6-4 12-11 12-21C83 16 71 4 50 4z" fill="${f}"/><circle cx="37" cy="34" r="9" fill="${b}"/><circle cx="63" cy="34" r="9" fill="${b}"/><path d="M50 45l-5 9h10z" fill="${b}"/><path d="M41 58v9M50 58v9M59 58v9" stroke="${b}" stroke-width="3"/>`,
  inflamable: (f, b) => `<g transform="translate(6 0) scale(.88)">${flame(f, b)}</g><rect x="12" y="88" width="76" height="9" fill="${f}"/>`,
  corrosivo: (f, b) => `<rect x="-7" y="-17" width="14" height="32" rx="2" transform="translate(28 20) rotate(62)" fill="${f}"/><rect x="-7" y="-17" width="14" height="32" rx="2" transform="translate(72 20) rotate(-62)" fill="${f}"/>${drop(f, 30, 44, 0.8)}${drop(f, 30, 60, 0.6)}${drop(f, 70, 44, 0.8)}${drop(f, 70, 60, 0.6)}
    <path d="M6 76h34v20H6z" fill="${f}"/><path d="M22 76a6 6 0 0 0 12 0" fill="${b}"/><path d="M60 78h34v18H60z" fill="${f}"/><path d="M64 78a6 6 0 0 0 12 0" fill="${b}"/><path d="M0 98h100" ${st(f, 3)}/>`,
  ruido: (f) => `<path d="M8 36h16l22-20v68L24 64H8z" fill="${f}"/><path d="M58 36a20 20 0 0 1 0 28M68 26a34 34 0 0 1 0 48M78 16a48 48 0 0 1 0 68" ${st(f, 6)}/>`,
  caliente: (f) => `<rect x="4" y="84" width="92" height="11" fill="${f}"/><path d="M28 74c-9-10 9-16 0-28s9-16 0-28M50 74c-9-10 9-16 0-28s9-16 0-28M72 74c-9-10 9-16 0-28s9-16 0-28" ${st(f, 5.5)}/>`,
  atrapamiento: (f, b) => `<circle cx="60" cy="27" r="25" fill="${f}"/><circle cx="60" cy="77" r="23" fill="${f}"/><path d="M60 16a11 11 0 1 1-11 11M60 66a11 11 0 1 0 11 11" stroke="${b}" stroke-width="3.5" fill="none"/><path d="M0 46h40c5 0 7 2 7 6s-2 6-7 6H0z" fill="${f}" stroke="${b}" stroke-width="3"/>`,
  golpe: (f) => `<rect x="2" y="4" width="96" height="14" fill="${f}"/><circle cx="50" cy="56" r="17" fill="${f}"/><path d="M38 78h24v20H38z" fill="${f}"/><path d="M30 34l-8-6M50 30v-6M70 34l8-6" ${st(f, 4)}/>`,
  radiacion: (f) => `<circle cx="50" cy="52" r="9" fill="${f}"/><path d="${[0, 1, 2].map((k) => sector(50, 52, 14, 44, (-120 + k * 120 - 30) * Math.PI / 180, (-120 + k * 120 + 30) * Math.PI / 180)).join('')}" fill="${f}"/>`,
  frio: (f) => `<g ${st(f, 6)}>${[0, 60, 120].map((a) => `<g transform="rotate(${a} 50 50)"><path d="M50 6v88"/><path d="M40 14l10 10 10-10M40 86l10-10 10 10"/></g>`).join('')}</g>`,
  biologico: (f, b) => `${[-90, 30, 150].map((a) => { const t = a * Math.PI / 180; return `<circle cx="${r1(50 + 17 * Math.cos(t))}" cy="${r1(54 + 17 * Math.sin(t))}" r="23" fill="${f}"/>`; }).join('')}${[-90, 30, 150].map((a) => { const t = a * Math.PI / 180; return `<circle cx="${r1(50 + 25 * Math.cos(t))}" cy="${r1(54 + 25 * Math.sin(t))}" r="14" fill="${b}"/>`; }).join('')}<circle cx="50" cy="54" r="9" fill="${b}"/><circle cx="50" cy="54" r="19" fill="none" stroke="${f}" stroke-width="5"/><circle cx="50" cy="54" r="5" fill="${b}"/>`,
  gas: (f, b) => `<path d="M34 40a16 16 0 0 1 32 0v54H34z" fill="${f}"/><rect x="44" y="12" width="12" height="14" fill="${f}"/><rect x="36" y="6" width="28" height="7" rx="2" fill="${f}"/><path d="M34 48h32" stroke="${b}" stroke-width="3.5"/>`,
  explosivo: (f) => `<path d="${(() => { let d = ''; for (let k = 0; k < 16; k++) { const a = (k / 16) * Math.PI * 2; const r = k % 2 ? 22 : 40; d += `${k ? 'L' : 'M'}${r1(50 + r * Math.cos(a))} ${r1(58 + r * Math.sin(a))}`; } return `${d}z`; })()}" fill="${f}"/><rect x="10" y="6" width="9" height="9" fill="${f}" transform="rotate(20 14 10)"/><rect x="80" y="8" width="8" height="8" fill="${f}"/><rect x="46" y="0" width="7" height="7" fill="${f}"/>`,
  general: (f) => `<rect x="42" y="4" width="16" height="62" rx="6" fill="${f}"/><circle cx="50" cy="86" r="9" fill="${f}"/>`,
  caida_objetos: (f) => `<rect x="52" y="2" width="22" height="18" fill="${f}" transform="rotate(14 63 11)"/><path d="M42 6v14M34 12v12" ${st(f, 3.5)}/><circle cx="46" cy="50" r="12" fill="${f}"/><path d="M20 98V82c0-10 8-16 18-16h16c10 0 18 6 18 16v16z" fill="${f}"/>`,
  vehiculos: (f, b) => `<path d="M4 72V58l12-5 13-19h40l15 19 12 5v14z" fill="${f}"/><path d="M34 40h14v14H26zM53 40h14l10 14H53z" fill="${b}"/><circle cx="26" cy="74" r="11" fill="${f}" stroke="${b}" stroke-width="3.5"/><circle cx="74" cy="74" r="11" fill="${f}" stroke="${b}" stroke-width="3.5"/>`,
  corte: (f, b) => `${hand(f)}<path d="M8 56 76 4l10 10-56 58z" fill="${f}" stroke="${b}" stroke-width="4"/>`,
  // Emergencia y evacuación (figura blanca)
  salida: (f) => `<path d="M64 4h32v90H64" fill="none" stroke="${f}" stroke-width="6"/><g transform="translate(-6 -2) scale(.86)">${runner(f)}</g>${arrowR(f, 4, 88, 50, 22)}`,
  via: (f) => `<path d="M8 38h48V18l36 32-36 32V62H8z" fill="${f}"/>`,
  zona: (f) => `<circle cx="50" cy="50" r="44" fill="none" stroke="${f}" stroke-width="6"/><g transform="translate(12 18) scale(.6)">${person(f, 40)}</g><g transform="translate(45 36) scale(.44)">${person(f, 40)}</g>`,
  punto: (f) => `<g fill="${f}"><path d="M4 4h22L18 12l12 12-6 6-12-12-8 8zM96 4H74l8 8-12 12 6 6 12-12 8 8zM4 96h22l-8-8 12-12-6-6-12 12-8-8zM96 96H74l8-8-12-12 6-6 12 12 8-8z"/></g><g transform="translate(23 30) scale(.38)">${person(f)}</g><g transform="translate(40 26) scale(.44)">${person(f)}</g><g transform="translate(58 30) scale(.38)">${person(f)}</g>`,
  auxilios: (f) => cross(f, 50, 50, 1.45),
  ducha: (f) => `<path d="M50 4v8M30 18h40l-8-8H38z" ${st(f, 5)}/><path d="M36 26l-4 10M50 26v10M64 26l4 10" ${st(f, 3.5)}/><g transform="translate(19 40) scale(.62)">${person(f)}</g>`,
  lavaojos: (f, b) => `<path d="M6 40c24-26 64-26 88 0-24 26-64 26-88 0z" fill="${f}"/><circle cx="50" cy="40" r="13" fill="${b}"/><circle cx="50" cy="40" r="6" fill="${f}"/><path d="M30 92c0-14 6-22 14-28M70 92c0-14-6-22-14-28" ${st(f, 5)}/><rect x="36" y="88" width="28" height="8" fill="${f}"/>`,
  camilla: (f) => `${cross(f, 50, 26, 0.7)}<path d="M4 64h92" ${st(f, 7)}/><rect x="14" y="54" width="72" height="8" fill="${f}"/><path d="M22 66l-6 14M78 66l6 14" ${st(f, 5)}/><circle cx="16" cy="84" r="6" fill="${f}"/><circle cx="84" cy="84" r="6" fill="${f}"/>`,
  telefono: (f) => `${handset(f)}${cross(f, 74, 26, 0.55)}`,
  dea: (f, b) => `<path d="M50 92 14 56C2 44 6 18 28 16c10 0 18 6 22 14 4-8 12-14 22-14 22 2 26 28 14 40z" fill="${f}"/><path d="M54 30 38 56h12l-6 22 18-30H50l8-18z" fill="${b}"/>${cross(f, 86, 12, 0.32)}`,
  luz: (f, b) => `<rect x="20" y="40" width="60" height="30" rx="4" fill="${f}"/><rect x="28" y="47" width="44" height="16" rx="2" fill="${b}"/><path d="M50 30V8M30 32 20 14M70 32l10-18M14 52H2M86 52h12" ${st(f, 5)}/><path d="M38 80h24" ${st(f, 6)}/>`,
  derrames: (f, b) => `<path d="M20 44h44l-6 48H26z" fill="${f}"/><path d="M18 40h48" ${st(f, 6)}/><path d="M28 56h28" stroke="${b}" stroke-width="3"/>${drop(f, 80, 30, 1.6)}<path d="M66 92h30" ${st(f, 5)}/>`,
  // Equipos contra incendio (figura blanca)
  extintor: (f) => `<rect x="26" y="32" width="30" height="62" rx="11" fill="${f}"/><rect x="34" y="20" width="14" height="12" fill="${f}"/><path d="M40 18h22l7 7" ${st(f, 5)}/><path d="M36 24C18 30 12 46 14 64" ${st(f, 5)}/><g transform="translate(58 46) scale(.4)">${flame(f, f, false)}</g>`,
  red_humeda: (f) => `<circle cx="42" cy="42" r="30" fill="none" stroke="${f}" stroke-width="8"/><circle cx="42" cy="42" r="15" fill="none" stroke="${f}" stroke-width="6"/><circle cx="42" cy="42" r="5" fill="${f}"/><path d="M42 72c8 12 26 16 42 8" ${st(f, 6)}/><path d="M80 74l14-6 4 9-14 6z" fill="${f}"/>`,
  alarma: (f, b) => `<rect x="10" y="10" width="62" height="62" rx="6" fill="${f}"/><circle cx="41" cy="41" r="16" fill="${b}"/><circle cx="41" cy="41" r="9" fill="${f}"/><path d="M80 30a24 24 0 0 1 0 22M90 22a36 36 0 0 1 0 38" ${st(f, 5)}/><g transform="translate(36 70) scale(.28)">${flame(f, f, false)}</g>`,
  telefono_inc: (f) => `${handset(f)}<g transform="translate(58 2) scale(.4)">${flame(f, f, false)}</g>`,
  hidrante: (f, b) => `<path d="M34 30a16 16 0 0 1 32 0z" fill="${f}"/><rect x="44" y="6" width="12" height="10" fill="${f}"/><rect x="30" y="30" width="40" height="58" fill="${f}"/><rect x="16" y="46" width="14" height="16" rx="2" fill="${f}"/><rect x="70" y="46" width="14" height="16" rx="2" fill="${f}"/><rect x="24" y="88" width="52" height="8" fill="${f}"/><circle cx="50" cy="56" r="7" fill="${b}"/>`,
  detector: (f, b) => `<rect x="10" y="8" width="80" height="8" fill="${f}"/><path d="M20 16h60v8c0 10-12 16-30 16S20 34 20 24z" fill="${f}"/><circle cx="50" cy="26" r="4" fill="${b}"/><path d="M34 56c6 6 26 6 32 0M26 70c12 10 36 10 48 0M18 84c18 14 46 14 64 0" ${st(f, 5)}/>`,
};

// ───────────── Catálogo de señales ─────────────
// [id, nombre, categoría, pictograma, palabras clave para buscar]
const CATALOG = [
  ['o_casco', 'Uso obligatorio de casco', 'obligacion', 'casco'],
  ['o_guantes', 'Uso obligatorio de guantes', 'obligacion', 'guantes'],
  ['o_lentes', 'Uso obligatorio de lentes de seguridad', 'obligacion', 'lentes'],
  ['o_auditivo', 'Uso obligatorio de protector auditivo', 'obligacion', 'auditivo'],
  ['o_calzado', 'Uso obligatorio de calzado de seguridad', 'obligacion', 'calzado'],
  ['o_arnes', 'Uso obligatorio de arnés de seguridad', 'obligacion', 'arnes'],
  ['o_mascarilla', 'Uso obligatorio de mascarilla o respirador', 'obligacion', 'mascarilla'],
  ['o_soldador', 'Uso obligatorio de careta de soldador', 'obligacion', 'soldador'],
  ['o_facial', 'Uso obligatorio de protector facial', 'obligacion', 'facial'],
  ['o_chaleco', 'Uso obligatorio de ropa reflectante', 'obligacion', 'chaleco'],
  ['o_manos', 'Lavarse las manos', 'obligacion', 'manos'],
  ['o_bloqueo', 'Bloquear y etiquetar antes de intervenir', 'obligacion', 'bloqueo'],
  ['p_fumar', 'Prohibido fumar', 'prohibicion', 'fumar'],
  ['p_pasar', 'Prohibido el paso (solo personal autorizado)', 'prohibicion', 'pasar'],
  ['p_fuego', 'Prohibido encender fuego', 'prohibicion', 'fuego'],
  ['p_celular', 'Prohibido usar celular', 'prohibicion', 'celular'],
  ['p_agua', 'No apagar con agua', 'prohibicion', 'agua'],
  ['p_peatones', 'Prohibido el paso de peatones', 'prohibicion', 'peatones'],
  ['p_comer', 'Prohibido comer y beber', 'prohibicion', 'comer'],
  ['p_tocar', 'Prohibido tocar', 'prohibicion', 'tocar'],
  ['a_electrico', 'Riesgo eléctrico', 'advertencia', 'electrico'],
  ['a_carga', 'Peligro: carga suspendida', 'advertencia', 'carga'],
  ['a_resbaladizo', 'Piso resbaladizo', 'advertencia', 'resbaladizo'],
  ['a_caida_nivel', 'Caída a distinto nivel', 'advertencia', 'caida_nivel'],
  ['a_montacargas', 'Tránsito de grúas horquilla', 'advertencia', 'montacargas'],
  ['a_vehiculos', 'Tránsito de vehículos', 'advertencia', 'vehiculos'],
  ['a_toxico', 'Sustancias tóxicas', 'advertencia', 'toxico'],
  ['a_inflamable', 'Materiales inflamables', 'advertencia', 'inflamable'],
  ['a_corrosivo', 'Sustancias corrosivas', 'advertencia', 'corrosivo'],
  ['a_ruido', 'Zona de ruido', 'advertencia', 'ruido'],
  ['a_caliente', 'Superficie caliente', 'advertencia', 'caliente'],
  ['a_atrapamiento', 'Riesgo de atrapamiento', 'advertencia', 'atrapamiento'],
  ['a_golpe', 'Riesgo de golpe en la cabeza', 'advertencia', 'golpe'],
  ['a_caida_objetos', 'Caída de objetos', 'advertencia', 'caida_objetos'],
  ['a_corte', 'Riesgo de corte', 'advertencia', 'corte'],
  ['a_radiacion', 'Radiación', 'advertencia', 'radiacion'],
  ['a_frio', 'Baja temperatura', 'advertencia', 'frio'],
  ['a_biologico', 'Riesgo biológico', 'advertencia', 'biologico'],
  ['a_gas', 'Gas comprimido', 'advertencia', 'gas'],
  ['a_explosivo', 'Materiales explosivos', 'advertencia', 'explosivo'],
  ['a_general', 'Peligro general', 'advertencia', 'general'],
  ['e_salida_der', 'Salida de emergencia (derecha)', 'emergencia', 'salida'],
  ['e_salida_izq', 'Salida de emergencia (izquierda)', 'emergencia', 'salida', true],
  ['e_via', 'Vía de evacuación', 'emergencia', 'via'],
  ['e_zona', 'Zona de seguridad', 'emergencia', 'zona'],
  ['e_punto', 'Punto de encuentro', 'emergencia', 'punto'],
  ['e_auxilios', 'Primeros auxilios', 'emergencia', 'auxilios'],
  ['e_ducha', 'Ducha de emergencia', 'emergencia', 'ducha'],
  ['e_lavaojos', 'Lavaojos de emergencia', 'emergencia', 'lavaojos'],
  ['e_camilla', 'Camilla', 'emergencia', 'camilla'],
  ['e_telefono', 'Teléfono de emergencia', 'emergencia', 'telefono'],
  ['e_dea', 'Desfibrilador (DEA)', 'emergencia', 'dea'],
  ['e_luz', 'Luz de emergencia', 'emergencia', 'luz'],
  ['e_derrames', 'Kit para derrames', 'emergencia', 'derrames'],
  ['f_extintor', 'Extintor', 'incendio', 'extintor'],
  ['f_red_humeda', 'Red húmeda (manguera)', 'incendio', 'red_humeda'],
  ['f_alarma', 'Alarma de incendio (pulsador)', 'incendio', 'alarma'],
  ['f_telefono', 'Teléfono de emergencia contra incendio', 'incendio', 'telefono_inc'],
  ['f_hidrante', 'Hidrante', 'incendio', 'hidrante'],
  ['f_detector', 'Detector de humo', 'incendio', 'detector'],
];

export const SIGNS = CATALOG.map(([id, name, cat, pic, mirror]) => ({ id, name, cat, pic, mirror: Boolean(mirror) }));
export const SIGN_IDS = new Set(SIGNS.map((s) => s.id));
export const signById = (id) => SIGNS.find((s) => s.id === id) ?? null;
export const EXIT_SIGNS = ['e_salida_der', 'e_salida_izq'];
export const MEETING_SIGNS = ['e_punto', 'e_zona'];

// Dibujo de la señal en una caja de 100 × 100 (sin <svg>): forma normalizada + pictograma.
export function signBody(id) {
  const s = signById(id);
  if (!s) return '';
  const pic = PIC[s.pic];
  const flip = (g) => (s.mirror ? `<g transform="translate(100 0) scale(-1 1)">${g}</g>` : g);
  if (s.cat === 'obligacion') {
    return `<circle cx="50" cy="50" r="49" fill="${C.white}"/><circle cx="50" cy="50" r="46" fill="${C.blue}"/><g transform="translate(21 21) scale(.58)">${pic(C.white, C.blue)}</g>`;
  }
  if (s.cat === 'prohibicion') {
    return `<circle cx="50" cy="50" r="49" fill="${C.white}"/><circle cx="50" cy="50" r="41" fill="none" stroke="${C.red}" stroke-width="11"/><g transform="translate(24 24) scale(.52)">${pic(C.black, C.white)}</g><path d="M21 21 79 79" stroke="${C.red}" stroke-width="10"/>`;
  }
  if (s.cat === 'advertencia') {
    return `<path d="M50 3 98 90H2z" fill="${C.black}" stroke="${C.black}" stroke-width="5" stroke-linejoin="round"/><path d="M50 15 88 83H12z" fill="${C.yellow}" stroke="${C.yellow}" stroke-width="3" stroke-linejoin="round"/><g transform="translate(28 38) scale(.44)">${pic(C.black, C.yellow)}</g>`;
  }
  const bg = s.cat === 'emergencia' ? C.green : C.red;
  return `<rect x="1" y="1" width="98" height="98" rx="9" fill="${C.white}"/><rect x="4" y="4" width="92" height="92" rx="7" fill="${bg}"/><g transform="translate(14 14) scale(.72)">${flip(pic(C.white, bg))}</g>`;
}

export const signSymbol = (id) => `<symbol id="rp-s-${id}" viewBox="0 0 100 100">${signBody(id)}</symbol>`;
export const signSvg = (id, size = 40, title = true) => {
  const s = signById(id);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="${size}" height="${size}" role="img" aria-label="${esc(s?.name ?? id)}">${title ? `<title>${esc(s?.name ?? id)}</title>` : ''}${signBody(id)}</svg>`;
};

// Recurso del plan de emergencia → señal.
export const RESOURCE_SIGN = {
  extintor: 'f_extintor', red_humeda: 'f_red_humeda', alarma: 'f_alarma', detector: 'f_detector', luz_emergencia: 'e_luz',
  botiquin: 'e_auxilios', camilla: 'e_camilla', desfibrilador: 'e_dea', ducha_emergencia: 'e_ducha', lavaojos: 'e_lavaojos',
  salida: 'e_salida_der', via_evacuacion: 'e_via', zona_seguridad: 'e_zona', punto_encuentro: 'e_punto', kit_derrames: 'e_derrames', otro: 'a_general',
};

// ───────────── Niveles de riesgo (matriz IPER 1-2-4) ─────────────
export const LEVELS = ['tolerable', 'moderado', 'importante', 'intolerable'];
export const LEVEL_LABEL = { tolerable: 'Tolerable', moderado: 'Moderado', importante: 'Importante', intolerable: 'Intolerable' };
export const LEVEL_STYLE = {
  intolerable: { fill: '#d32f2f', op: 0.36, stroke: '#9a1b1b', mark: '#b71c1c', text: '#ffffff', zone: 'Rojo' },
  importante: { fill: '#f57c00', op: 0.3, stroke: '#b45309', mark: '#ef6c00', text: '#ffffff', zone: 'Naranjo' },
  moderado: { fill: '#fbc02d', op: 0.34, stroke: '#a77b00', mark: '#f9a825', text: '#1a1a1a', zone: 'Amarillo' },
  tolerable: { fill: '#43a047', op: 0.24, stroke: '#2e7d32', mark: '#2e7d32', text: '#ffffff', zone: 'Verde' },
  none: { fill: '#b0bec5', op: 0.18, stroke: '#607d8b', mark: '#607d8b', text: '#ffffff', zone: 'Gris' },
};
export const levelRank = (l) => LEVELS.indexOf(l);
export const maxLevel = (levels) => levels.reduce((m, l) => (levelRank(l) > levelRank(m) ? l : m), null);

// ───────────── Tipos de área ─────────────
export const AREA_KINDS = {
  oficina: ['Oficinas', /oficin|recepci|administra|sala de reuni|gerenc|instalaci[oó]n de faena/],
  bodega: ['Bodega', /bodega|almac[eé]n|acopio|pa[ñn]ol|rack|archivo/],
  carga: ['Área de carga', /carga|and[eé]n|despacho|recepci[oó]n de mat/],
  produccion: ['Producción', /producci|planta|proceso|l[ií]nea|molienda|chancado|manufactur|operaci[oó]n/],
  taller: ['Taller', /taller|mantenci|mec[aá]nic|maestranza/],
  soldadura: ['Soldadura', /soldad|oxicorte|corte y soldadura/],
  electrico: ['Sala eléctrica', /el[eé]ctric|tablero|subestaci|transformador|generador/],
  quimicos: ['Sustancias peligrosas', /qu[ií]mic|reactiv|sustanc|combustible|lubricant|pintura|laboratorio/],
  banos: ['Baños / vestidores', /ba[ñn]o|vestidor|servicios higi|ducha/],
  comedor: ['Comedor / cocina', /comedor|casino|cocina|colaci/],
  estacionamiento: ['Estacionamiento', /estaciona/],
  patio: ['Patio / maniobras', /patio|maniobra|exterior|acceso vehic|circulaci/],
  obra: ['Obra / frente de trabajo', /obra|construcci|edificio|frente de trabajo|excavaci|altura|andamio|gr[uú]a torre/],
  pasillo: ['Pasillo / circulación', /pasillo|hall|escalera|circulaci[oó]n peat/],
  otro: ['Otro', /$^/],
};
export const AREA_KIND_KEYS = Object.keys(AREA_KINDS);
export const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
export function inferKind(name) {
  const n = norm(name);
  for (const k of AREA_KIND_KEYS) if (k !== 'otro' && AREA_KINDS[k][1].test(n)) return k;
  for (const k of AREA_KIND_KEYS) if (k !== 'otro' && AREA_KINDS[k][1].test(String(name ?? '').toLowerCase())) return k;
  return 'otro';
}

// ───────────── Geometría ─────────────
const rad = (deg) => (deg * Math.PI) / 180;
export const isArea = (it) => it.t === 'area' || it.t === 'zone';
export function rectCorners(it) {
  const cx = it.x + it.w / 2;
  const cy = it.y + it.h / 2;
  const a = rad(it.rot || 0);
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => {
    const lx = (sx * it.w) / 2;
    const ly = (sy * it.h) / 2;
    return [cx + lx * cos - ly * sin, cy + lx * sin + ly * cos];
  });
}
export function areaPolygon(it) {
  return it.t === 'zone' ? it.pts : rectCorners(it);
}
export function pointInPoly([x, y], pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i];
    const [xj, yj] = pts[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
export function polyCentroid(pts) {
  let a = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const f = pts[j][0] * pts[i][1] - pts[i][0] * pts[j][1];
    a += f;
    cx += (pts[j][0] + pts[i][0]) * f;
    cy += (pts[j][1] + pts[i][1]) * f;
  }
  if (Math.abs(a) < 1e-6) return [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length];
  return [cx / (3 * a), cy / (3 * a)];
}
export const areaCenter = (it) => (it.t === 'zone' ? polyCentroid(it.pts) : [it.x + it.w / 2, it.y + it.h / 2]);
export function bbox(pts) {
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
}
export function itemBox(it) {
  if (it.t === 'area') return bbox(rectCorners(it));
  if (it.t === 'zone' || it.t === 'wall' || it.t === 'route') return bbox(it.pts);
  if (it.t === 'sign') return { x: it.x - it.s / 2, y: it.y - it.s / 2, w: it.s, h: it.s };
  if (it.t === 'risk') return { x: it.x - 12, y: it.y - 12, w: 24, h: 24 };
  if (it.t === 'door') return bbox([[it.x, it.y], [it.x + Math.cos(rad(it.rot || 0)) * it.w, it.y + Math.sin(rad(it.rot || 0)) * it.w], [it.x + Math.sin(rad(it.rot || 0)) * it.w, it.y - Math.cos(rad(it.rot || 0)) * it.w]]);
  if (it.t === 'text') { const w = String(it.text).length * it.fs * 0.56; return { x: it.x - w / 2, y: it.y - it.fs * 0.8, w, h: it.fs * 1.1 }; }
  return { x: it.x ?? 0, y: it.y ?? 0, w: 0, h: 0 };
}
const distSeg = ([px, py], [ax, ay], [bx, by]) => {
  const dx = bx - ax;
  const dy = by - ay;
  const l = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
};
export const distToPoly = (p, pts) => Math.min(...pts.map((a, i) => distSeg(p, a, pts[(i + 1) % pts.length])));
export const distToPolyline = (p, pts) => Math.min(...pts.slice(1).map((b, i) => distSeg(p, pts[i], b)));
export const pointInArea = (p, it) => pointInPoly(p, areaPolygon(it));
// Área (la más pequeña) que contiene un punto.
export function areaAt(doc, p) {
  let best = null;
  let bestA = Infinity;
  for (const it of doc.items) {
    if (!isArea(it) || !pointInArea(p, it)) continue;
    const b = itemBox(it);
    if (b.w * b.h < bestA) { best = it; bestA = b.w * b.h; }
  }
  return best;
}
// Nombre del área en una o dos líneas (los nombres largos se parten para que se lean mejor).
export function labelLines(name) {
  const s = String(name || '').trim();
  if (s.length <= 13 || !s.includes(' ')) return [s];
  const words = s.split(/\s+/);
  let best = [s];
  let bestLen = Infinity;
  for (let i = 1; i < words.length; i++) {
    const a = words.slice(0, i).join(' ');
    const b = words.slice(i).join(' ');
    const m = Math.max(a.length, b.length);
    if (m < bestLen) { bestLen = m; best = [a, b]; }
  }
  return best;
}
export function areaLabelSize(it) {
  const b = it.t === 'zone' ? bbox(it.pts) : { w: it.w, h: it.h };
  const lines = labelLines(it.name);
  const n = Math.max(4, ...lines.map((l) => l.length));
  return Math.max(9, Math.min(22, (b.w * 0.84) / (n * 0.6), b.h / (lines.length * 1.6 + 2.6)));
}
const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

// Cajas ocupadas (señales, marcadores, textos y nombres de área) para no encimar lo que se ubica automáticamente.
export function occupied(doc, extra = []) {
  const boxes = [];
  for (const it of doc.items) {
    if (it.t === 'sign' || it.t === 'risk' || it.t === 'text') boxes.push(itemBox(it));
    if (isArea(it)) {
      const [cx, cy] = areaCenter(it);
      const fs = areaLabelSize(it);
      const lines = labelLines(it.name);
      const w = Math.min(Math.max(...lines.map((l) => l.length)) * fs * 0.62 + 12, (it.t === 'zone' ? bbox(it.pts).w : it.w) * 0.9);
      const top = cy - fs * (1.1 + (lines.length - 1) * 0.6);
      boxes.push({ x: cx - w / 2, y: top, w, h: fs * (2.5 + (lines.length - 1) * 1.2) });
    }
  }
  return boxes.concat(extra);
}

// Puntos libres dentro de un área para piezas de tamaño s (primero esquinas y bordes; con prefer='center', junto al nombre).
export function freeSpots(doc, area, count, s, { taken = occupied(doc), prefer = 'edge', gap = 6 } = {}) {
  const poly = areaPolygon(area);
  const box = bbox(poly);
  const [cx, cy] = areaCenter(area);
  const out = [];
  let size = s;
  for (let attempt = 0; attempt < 3 && out.length < count; attempt++) {
    const step = size + gap;
    const m = size / 2 + 8;
    const cands = [];
    for (let y = box.y + m; y <= box.y + box.h - m + 0.01; y += step / 2) {
      for (let x = box.x + m; x <= box.x + box.w - m + 0.01; x += step / 2) {
        const h = size / 2 + 3;
        const corners = [[x - h, y - h], [x + h, y - h], [x + h, y + h], [x - h, y + h], [x, y]];
        if (!corners.every((c) => pointInPoly(c, poly))) continue;
        const edge = distToPoly([x, y], poly);
        const score = prefer === 'center' ? Math.hypot(x - cx, (y - cy) * 1.6) : edge * 4 + Math.hypot(x - box.x, y - box.y) * 0.02;
        cands.push({ x, y, score });
      }
    }
    cands.sort((a, b) => a.score - b.score);
    for (const c of cands) {
      if (out.length >= count) break;
      const r = { x: c.x - size / 2 - gap / 2, y: c.y - size / 2 - gap / 2, w: size + gap, h: size + gap };
      if (taken.some((t) => overlaps(r, t))) continue;
      taken.push(r);
      out.push({ x: r1(c.x), y: r1(c.y), s: r1(size) });
    }
    size = Math.max(16, size * 0.75);
  }
  // Sin espacio libre: se apilan junto al centro (el usuario los acomoda).
  while (out.length < count) {
    const k = out.length;
    out.push({ x: r1(cx + ((k % 3) - 1) * (s + 4)), y: r1(cy + s + Math.floor(k / 3) * (s + 4)), s: r1(Math.max(16, s * 0.75)), tight: true });
  }
  return out;
}

// ───────────── Vinculación automática con la matriz IPER ─────────────
const STOP = new Set(['de', 'del', 'la', 'las', 'el', 'los', 'y', 'en', 'a', 'al', 'con', 'por', 'para', 'area', 'zona', 'sala', 'sector']);
const tokens = (s) => norm(s).split(/[^a-z0-9ñ]+/).filter((t) => t.length > 2 && !STOP.has(t)).map((t) => t.slice(0, 6));
export function linkScore(area, row) {
  const a = new Set(tokens(area.name));
  if (!a.size) return 0;
  const proc = tokens(row.process);
  const act = tokens(`${row.activity} ${row.hazard}`);
  let score = 0;
  for (const t of proc) if (a.has(t)) score += 3;
  for (const t of act) if (a.has(t)) score += 1;
  const kind = area.kind && area.kind !== 'otro' ? area.kind : inferKind(area.name);
  if (kind !== 'otro' && kind === inferKind(row.process)) score += 2;
  return score;
}
// Asigna cada fila sin área a la que mejor coincide por nombre (proceso/actividad). Devuelve cuántas se vincularon.
export function autoLink(doc, rows) {
  const areas = doc.items.filter(isArea);
  const linked = new Set(areas.flatMap((a) => a.iper ?? []));
  let n = 0;
  for (const row of rows) {
    if (linked.has(row.id)) continue;
    let best = null;
    let bestScore = 1;
    for (const a of areas) {
      const sc = linkScore(a, row);
      if (sc > bestScore) { best = a; bestScore = sc; }
    }
    if (best) { best.iper = [...(best.iper ?? []), row.id]; n += 1; }
  }
  return n;
}
export function areaLevel(area, rowsById) {
  return maxLevel((area.iper ?? []).map((id) => rowsById[id]?.level).filter(Boolean));
}
// Mantiene un marcador numerado por cada fila IPER vinculada a un área (agrega los que faltan y quita los sobrantes).
export function syncRiskMarkers(doc, rowsById, newId) {
  const want = new Set();
  for (const a of doc.items.filter(isArea)) for (const rid of a.iper ?? []) if (rowsById[rid]) want.add(`${a.id}|${rid}`);
  const have = new Set();
  let changed = false;
  doc.items = doc.items.filter((it) => {
    if (it.t !== 'risk') return true;
    const k = `${it.area}|${it.iper}`;
    if (!want.has(k) || have.has(k)) { changed = true; return false; }
    have.add(k);
    return true;
  });
  const byArea = {};
  for (const k of want) if (!have.has(k)) { const [aid, rid] = k.split('|'); (byArea[aid] ??= []).push(rid); }
  const taken = occupied(doc);
  for (const [aid, rids] of Object.entries(byArea)) {
    const area = doc.items.find((x) => x.id === aid);
    rids.sort((x, y) => levelRank(rowsById[y].level) - levelRank(rowsById[x].level));
    const spots = freeSpots(doc, area, rids.length, 24, { taken, prefer: 'center', gap: 4 });
    rids.forEach((rid, i) => doc.items.push({ id: newId(), t: 'risk', iper: rid, area: aid, x: spots[i].x, y: spots[i].y }));
    changed = true;
  }
  return changed;
}
// Número de cada marcador (orden: nivel de riesgo, luego área y posición en el plano).
export function riskNumbers(doc, rowsById) {
  const areaOrder = Object.fromEntries(doc.items.filter(isArea).map((a, i) => [a.id, i]));
  const marks = doc.items.filter((it) => it.t === 'risk' && rowsById[it.iper]);
  marks.sort((a, b) => (levelRank(rowsById[b.iper].level) - levelRank(rowsById[a.iper].level)) || ((areaOrder[a.area] ?? 999) - (areaOrder[b.area] ?? 999)) || (a.y - b.y) || (a.x - b.x));
  return new Map(marks.map((m, i) => [m.id, i + 1]));
}
export function mapSummary(doc) {
  const signs = doc.items.filter((it) => it.t === 'sign');
  return {
    signs: signs.length,
    areas: doc.items.filter(isArea).length,
    routes: doc.items.filter((it) => it.t === 'route').length,
    has_exit: signs.some((s) => EXIT_SIGNS.includes(s.sign)),
    has_meeting_point: signs.some((s) => MEETING_SIGNS.includes(s.sign)),
  };
}

// ───────────── Dibujo del plano ─────────────
export const EVAC_GREEN = '#00843d';
function chevrons(pts, k) {
  let out = '';
  const every = 90;
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1];
    const [bx, by] = pts[i];
    const len = Math.hypot(bx - ax, by - ay);
    const ang = (Math.atan2(by - ay, bx - ax) * 180) / Math.PI;
    const n = Math.max(1, Math.floor(len / every));
    for (let j = 0; j < n; j++) {
      const t = (j + 0.5) / n;
      if (i === pts.length - 1 && t > 0.8) continue;
      out += `<path d="M-6-7 4 0-6 7" transform="translate(${r1(ax + (bx - ax) * t)} ${r1(ay + (by - ay) * t)}) rotate(${r1(ang)}) scale(${k})" fill="none" stroke="${EVAC_GREEN}" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>`;
    }
  }
  return out;
}
const pts2 = (pts) => pts.map((p) => `${r1(p[0])},${r1(p[1])}`).join(' ');

// opts: { rows: {id: {level,...}}, bgHref, ghosts: [{sign,x,y,s}], ids: true (data-id para el editor), labels: true }
export function renderMapInner(doc, opts = {}) {
  const rows = opts.rows ?? {};
  const used = new Set();
  const nums = riskNumbers(doc, rows);
  const idA = (it) => (opts.ids ? ` data-id="${esc(it.id)}"` : '');
  const bg = doc.bg && opts.bgHref ? `<image href="${esc(opts.bgHref)}" x="${doc.bg.x}" y="${doc.bg.y}" width="${doc.bg.w}" height="${doc.bg.h}" opacity="${doc.bg.opacity ?? 0.6}" preserveAspectRatio="none"/>` : '';
  let areas = '';
  let labels = '';
  let walls = '';
  let doors = '';
  let routes = '';
  let marks = '';
  let signs = '';
  let texts = '';
  for (const it of doc.items) {
    if (isArea(it)) {
      const lv = areaLevel(it, rows) ?? 'none';
      const S = LEVEL_STYLE[lv];
      const shape = it.t === 'zone'
        ? `<polygon points="${pts2(it.pts)}"`
        : `<rect x="${r1(it.x)}" y="${r1(it.y)}" width="${r1(it.w)}" height="${r1(it.h)}"${it.rot ? ` transform="rotate(${r1(it.rot)} ${r1(it.x + it.w / 2)} ${r1(it.y + it.h / 2)})"` : ''}`;
      areas += `<g class="rp-area"${idA(it)}>${shape} fill="${S.fill}" fill-opacity="${S.op}" stroke="${S.stroke}" stroke-width="2"/></g>`;
      if (opts.labels !== false && it.name) {
        const [cx, cy] = areaCenter(it);
        const fs = areaLabelSize(it);
        const lines = labelLines(it.name);
        const y0 = cy - ((lines.length - 1) * fs * 1.12) / 2;
        const sub = lv !== 'none' ? `<text x="${r1(cx)}" y="${r1(y0 + (lines.length - 1) * fs * 1.12 + fs * 0.95)}" font-size="${r1(fs * 0.58)}" font-weight="600" fill="${S.stroke}" text-anchor="middle" paint-order="stroke" stroke="#ffffff" stroke-width="${r1(fs * 0.16)}" stroke-opacity=".8">Riesgo ${LEVEL_LABEL[lv].toLowerCase()}</text>` : '';
        labels += `<g class="rp-label" pointer-events="none"><text x="${r1(cx)}" y="${r1(y0)}" font-size="${r1(fs)}" font-weight="700" fill="#1f2a27" text-anchor="middle" paint-order="stroke" stroke="#ffffff" stroke-width="${r1(fs * 0.22)}" stroke-opacity=".85">${lines.map((l, i) => `<tspan x="${r1(cx)}" dy="${i ? r1(fs * 1.12) : 0}">${esc(l)}</tspan>`).join('')}</text>${sub}</g>`;
      }
    } else if (it.t === 'wall') {
      walls += `<polyline${idA(it)} class="rp-wall" points="${pts2(it.pts)}" fill="none" stroke="#2f3b38" stroke-width="${it.th ?? 8}" stroke-linecap="square" stroke-linejoin="miter"/>`;
    } else if (it.t === 'door') {
      const w = it.w;
      doors += `<g${idA(it)} class="rp-door" transform="translate(${r1(it.x)} ${r1(it.y)}) rotate(${r1(it.rot || 0)})"><rect x="0" y="-6" width="${w}" height="12" fill="#ffffff"/><path d="M0 0V${-w}M${w} 0A${w} ${w} 0 0 0 0 ${-w}" fill="none" stroke="#2f3b38" stroke-width="2"/><path d="M0 0H${w}" stroke="#2f3b38" stroke-width="1" stroke-dasharray="3 3"/><rect x="-2" y="${-w - 2}" width="${w + 4}" height="${w + 8}" fill="transparent"/></g>`;
    } else if (it.t === 'route' && it.pts.length > 1) {
      const k = opts.routeScale ?? 1;
      routes += `<g${idA(it)} class="rp-route"><polyline points="${pts2(it.pts)}" fill="none" stroke="#ffffff" stroke-width="${9 * k}" stroke-linecap="round" stroke-linejoin="round" opacity=".85"/><polyline points="${pts2(it.pts)}" fill="none" stroke="${EVAC_GREEN}" stroke-width="${4.5 * k}" stroke-dasharray="${14 * k} ${8 * k}" stroke-linecap="round" stroke-linejoin="round" marker-end="url(#rp-arrow)"/>${chevrons(it.pts, k)}<polyline points="${pts2(it.pts)}" fill="none" stroke="transparent" stroke-width="18"/></g>`;
    } else if (it.t === 'risk') {
      const row = rows[it.iper];
      if (!row) continue;
      const S = LEVEL_STYLE[row.level] ?? LEVEL_STYLE.none;
      const n = nums.get(it.id) ?? '?';
      marks += `<g${idA(it)} class="rp-risk" transform="translate(${r1(it.x)} ${r1(it.y)})"><circle r="11.5" fill="${S.mark}" stroke="#ffffff" stroke-width="2.5"/><text y="4.6" font-size="${String(n).length > 1 ? 11.5 : 13}" font-weight="700" fill="${S.text}" text-anchor="middle">${n}</text>${opts.titles ? `<title>${esc(`${n}. ${row.hazard} → ${row.risk} (${LEVEL_LABEL[row.level]})`)}</title>` : ''}</g>`;
    } else if (it.t === 'sign' && SIGN_IDS.has(it.sign)) {
      used.add(it.sign);
      const h = it.s / 2;
      const rot = it.rot ? ` rotate(${r1(it.rot)})` : '';
      signs += `<g${idA(it)} class="rp-sign" transform="translate(${r1(it.x)} ${r1(it.y)})${rot}"><use href="#rp-s-${it.sign}" x="${-h}" y="${-h}" width="${it.s}" height="${it.s}"/>${opts.titles ? `<title>${esc(signById(it.sign).name + (it.note ? ` · ${it.note}` : ''))}</title>` : ''}</g>`;
    } else if (it.t === 'text') {
      texts += `<text${idA(it)} class="rp-text" x="${r1(it.x)}" y="${r1(it.y)}" font-size="${it.fs}" font-weight="600" fill="#1f2a27" text-anchor="middle"${it.rot ? ` transform="rotate(${r1(it.rot)} ${r1(it.x)} ${r1(it.y)})"` : ''}>${esc(it.text)}</text>`;
    }
  }
  let ghosts = '';
  for (const g of opts.ghosts ?? []) {
    if (!SIGN_IDS.has(g.sign)) continue;
    used.add(g.sign);
    const h = g.s / 2;
    ghosts += `<g class="rp-ghost" data-ghost="${esc(g.key ?? '')}" transform="translate(${r1(g.x)} ${r1(g.y)})" opacity="${g.on === false ? 0.25 : 0.9}"><rect x="${-h - 3}" y="${-h - 3}" width="${g.s + 6}" height="${g.s + 6}" rx="4" fill="none" stroke="#1c5a4c" stroke-width="1.5" stroke-dasharray="4 3"/><use href="#rp-s-${g.sign}" x="${-h}" y="${-h}" width="${g.s}" height="${g.s}"/></g>`;
  }
  const defs = `<defs><marker id="rp-arrow" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="4.2" markerHeight="4.2" orient="auto-start-reverse" markerUnits="strokeWidth"><path d="M0 0 10 5 0 10z" fill="${EVAC_GREEN}"/></marker>${[...used].map(signSymbol).join('')}</defs>`;
  return { defs, body: `${bg}<g class="rp-l-areas">${areas}</g><g class="rp-l-walls">${walls}</g><g class="rp-l-doors">${doors}</g><g class="rp-l-labels">${labels}</g><g class="rp-l-routes">${routes}</g><g class="rp-l-texts">${texts}</g><g class="rp-l-signs">${signs}</g><g class="rp-l-risks">${marks}</g><g class="rp-l-ghosts">${ghosts}</g>`, used: [...used], numbers: nums };
}

// Recuadro que contiene todo lo dibujado (con margen): la impresión y la lámina aprovechan el papel.
export function contentBox(doc, pad = 30) {
  const boxes = doc.items.map(itemBox).filter((b) => Number.isFinite(b.x) && Number.isFinite(b.w));
  if (doc.bg) boxes.push({ x: doc.bg.x, y: doc.bg.y, w: doc.bg.w, h: doc.bg.h });
  if (!boxes.length) return { x: 0, y: 0, w: doc.w, h: doc.h };
  const x0 = Math.min(...boxes.map((b) => b.x)) - pad;
  const y0 = Math.min(...boxes.map((b) => b.y)) - pad;
  const x1 = Math.max(...boxes.map((b) => b.x + b.w)) + pad;
  const y1 = Math.max(...boxes.map((b) => b.y + b.h)) + pad;
  return { x: r1(x0), y: r1(y0), w: r1(Math.max(50, x1 - x0)), h: r1(Math.max(50, y1 - y0)) };
}

export function renderMapSvg(doc, opts = {}) {
  const { defs, body } = renderMapInner(doc, opts);
  const attrs = opts.attrs ?? '';
  const vb = opts.crop ? contentBox(doc) : { x: 0, y: 0, w: doc.w, h: doc.h };
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb.x} ${vb.y} ${vb.w} ${vb.h}" font-family="Segoe UI, Arial, Helvetica, sans-serif"${attrs}>${defs}<rect x="${vb.x}" y="${vb.y}" width="${vb.w}" height="${vb.h}" fill="#ffffff"/>${body}</svg>`;
}

// Leyendas compartidas por la impresión y la lámina descargable.
export function legendData(doc, rows) {
  const nums = riskNumbers(doc, rows);
  const areaName = Object.fromEntries(doc.items.filter(isArea).map((a) => [a.id, a.name || 'Sin nombre']));
  const risks = doc.items.filter((it) => it.t === 'risk' && nums.has(it.id)).map((it) => ({ n: nums.get(it.id), area: areaName[it.area] ?? '—', row: rows[it.iper] })).sort((a, b) => a.n - b.n);
  const usedSigns = [...new Set(doc.items.filter((it) => it.t === 'sign' && SIGN_IDS.has(it.sign)).map((it) => it.sign))];
  const order = Object.keys(SIGN_CATS);
  usedSigns.sort((a, b) => (order.indexOf(signById(a).cat) - order.indexOf(signById(b).cat)) || SIGNS.findIndex((s) => s.id === a) - SIGNS.findIndex((s) => s.id === b));
  const levels = [...new Set(doc.items.filter(isArea).map((a) => areaLevel(a, rows) ?? 'none'))].sort((a, b) => levelRank(b) - levelRank(a));
  return { risks, signs: usedSigns, levels, summary: mapSummary(doc) };
}

// Lámina completa (título, plano, leyendas y tabla de riesgos) para descargar como SVG o PNG.
export function renderPoster(doc, opts = {}) {
  const W = 1684;
  const H = 1190;
  const rows = opts.rows ?? {};
  const L = legendData(doc, rows);
  const mapBox = { x: 28, y: 118, w: 1250, h: 780 };
  const vb = contentBox(doc);
  const k = Math.min(mapBox.w / vb.w, mapBox.h / vb.h);
  const mw = vb.w * k;
  const mh = vb.h * k;
  const mx = mapBox.x + (mapBox.w - mw) / 2;
  const my = mapBox.y + (mapBox.h - mh) / 2;
  const inner = renderMapInner(doc, { rows, bgHref: opts.bgHref });
  const T = (x, y, s, txt, extra = '') => `<text x="${x}" y="${y}" font-size="${s}" ${extra}>${esc(txt)}</text>`;
  const cut = (s, n) => (String(s).length > n ? `${String(s).slice(0, n - 1)}…` : String(s));
  let side = '';
  let y = 132;
  const col = 1300;
  side += T(col, y, 15, 'NIVEL DE RIESGO DEL ÁREA', 'font-weight="700" letter-spacing="1" fill="#1c5a4c"');
  y += 14;
  for (const [lv, label] of [['intolerable', 'Intolerable'], ['importante', 'Importante'], ['moderado', 'Moderado'], ['tolerable', 'Tolerable'], ['none', 'Sin riesgos vinculados']]) {
    const S = LEVEL_STYLE[lv];
    side += `<rect x="${col}" y="${y}" width="30" height="18" fill="${S.fill}" fill-opacity="${Math.min(1, S.op * 2)}" stroke="${S.stroke}" stroke-width="1.5"/>${T(col + 40, y + 14, 14, label, 'fill="#1f2a27"')}`;
    y += 24;
  }
  y += 22;
  side += T(col, y, 15, 'EVACUACIÓN', 'font-weight="700" letter-spacing="1" fill="#1c5a4c"');
  y += 16;
  side += `<path d="M${col} ${y + 9}h34" stroke="${EVAC_GREEN}" stroke-width="4.5" stroke-dasharray="10 6" marker-end="url(#rp-arrow)"/>${T(col + 48, y + 14, 14, 'Vía de evacuación', 'fill="#1f2a27"')}`;
  y += 28;
  for (const [id, label, ok] of [['e_salida_der', 'Salida de emergencia', L.summary.has_exit], ['e_punto', 'Punto de encuentro', L.summary.has_meeting_point]]) {
    side += `<use href="#rp-s-${id}" x="${col + 3}" y="${y}" width="26" height="26"/>${T(col + 48, y + 18, 14, ok ? label : `${label} (falta)`, `fill="${ok ? '#1f2a27' : '#b3261e'}"`)}`;
    y += 32;
  }
  side += `<g transform="translate(${col + 15} ${y + 10})"><circle r="11" fill="${LEVEL_STYLE.importante.mark}" stroke="#fff" stroke-width="2"/><text y="4.5" font-size="12" font-weight="700" fill="#fff" text-anchor="middle">1</text></g>${T(col + 48, y + 15, 14, 'Riesgo numerado (ver tabla)', 'fill="#1f2a27"')}`;
  y += 52;
  side += T(col, y, 15, 'SEÑALÉTICA', 'font-weight="700" letter-spacing="1" fill="#1c5a4c"');
  y += 10;
  const usedForDefs = new Set(inner.used);
  usedForDefs.add('e_salida_der');
  usedForDefs.add('e_punto');
  const perCol = L.signs.length > 18 ? 2 : 1;
  const colW = 360 / perCol;
  L.signs.slice(0, 36).forEach((id, i) => {
    usedForDefs.add(id);
    const cx = col + (i % perCol) * colW;
    const cy = y + Math.floor(i / perCol) * 36;
    side += `<use href="#rp-s-${id}" x="${cx}" y="${cy}" width="30" height="30"/>${T(cx + 38, cy + 20, perCol > 1 ? 11.5 : 13, cut(signById(id).name, perCol > 1 ? 24 : 44), 'fill="#1f2a27"')}`;
  });
  // Tabla de riesgos (dos columnas)
  let table = '';
  const ty = 926;
  table += T(28, ty, 15, 'RIESGOS PRINCIPALES (MIPER)', 'font-weight="700" letter-spacing="1" fill="#1c5a4c"');
  const maxRows = 14;
  L.risks.slice(0, maxRows * 2).forEach((r, i) => {
    const c = Math.floor(i / maxRows);
    const x = 28 + c * 820;
    const yy = ty + 22 + (i % maxRows) * 17;
    const S = LEVEL_STYLE[r.row.level];
    table += `<circle cx="${x + 9}" cy="${yy - 4}" r="7.5" fill="${S.mark}"/><text x="${x + 9}" y="${yy - 0.5}" font-size="9" font-weight="700" fill="${S.text}" text-anchor="middle">${r.n}</text>`;
    table += T(x + 24, yy, 12.5, `${cut(r.area, 22)} · ${cut(`${r.row.hazard} → ${r.row.risk}`, 60)} · ${LEVEL_LABEL[r.row.level]}`, 'fill="#1f2a27"');
  });
  if (L.risks.length > maxRows * 2) table += T(28, ty + 22 + maxRows * 17, 12, `… y ${L.risks.length - maxRows * 2} más en la versión impresa.`, 'fill="#5b6b66"');
  if (!L.risks.length) table += T(28, ty + 24, 13, 'Sin riesgos vinculados a las áreas del plano.', 'fill="#5b6b66"');
  const logo = opts.logo ? `<image href="${esc(opts.logo)}" x="${W - 228}" y="20" width="200" height="64" preserveAspectRatio="xMaxYMid meet"/>` : '';
  const defs = inner.defs.replace('</defs>', `${[...usedForDefs].filter((id) => !inner.used.includes(id)).map(signSymbol).join('')}</defs>`);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="Segoe UI, Arial, Helvetica, sans-serif">${defs}
<rect width="${W}" height="${H}" fill="#ffffff"/><rect x="0" y="0" width="${W}" height="8" fill="#1c5a4c"/>
${T(28, 58, 34, opts.title ?? 'Mapa de riesgos', 'font-weight="800" fill="#17211e" letter-spacing=".5"')}
${T(28, 88, 15, opts.subtitle ?? '', 'fill="#5b6b66"')}${logo}
<path d="M28 102H${W - 28}" stroke="#1c5a4c" stroke-width="2"/>
<rect x="${mapBox.x}" y="${mapBox.y}" width="${mapBox.w}" height="${mapBox.h}" fill="#f6f8f7" stroke="#d5dbd8"/>
<svg x="${r1(mx)}" y="${r1(my)}" width="${r1(mw)}" height="${r1(mh)}" viewBox="${vb.x} ${vb.y} ${vb.w} ${vb.h}"><rect x="${vb.x}" y="${vb.y}" width="${vb.w}" height="${vb.h}" fill="#ffffff"/>${inner.body}</svg>
${side}${table}
<path d="M28 ${H - 40}H${W - 28}" stroke="#d5dbd8"/>
${T(28, H - 18, 12.5, opts.footer ?? '', 'fill="#5b6b66"')}
${T(W - 28, H - 18, 12.5, 'Actualizar cuando cambie la matriz de riesgos (DS 44, art. 62) · Prevenzo', 'fill="#5b6b66" text-anchor="end"')}
</svg>`;
}

// ───────────── Plantillas para empezar ─────────────
export const TEMPLATES = {
  oficina: { label: 'Oficina', hint: 'Recepción, oficinas, sala de reuniones, baños y cocina' },
  galpon: { label: 'Galpón / bodega', hint: 'Bodega con racks, área de carga, patio y oficinas' },
  taller: { label: 'Taller', hint: 'Taller mecánico, soldadura, pañol y sala eléctrica' },
  obra: { label: 'Obra de construcción', hint: 'Instalación de faena, acopio, frente de trabajo y grúa' },
};

export function makeTemplate(key, newId) {
  const items = [];
  const A = (name, kind, x, y, w, h) => items.push({ id: newId(), t: 'area', name, kind, x, y, w, h, rot: 0, iper: [] });
  const Wl = (pts, th = 8) => items.push({ id: newId(), t: 'wall', pts, th });
  const D = (x, y, w, rot = 0) => items.push({ id: newId(), t: 'door', x, y, w, rot });
  const S = (sign, x, y, s = 34) => items.push({ id: newId(), t: 'sign', sign, x, y, s, rot: 0 });
  const R = (pts) => items.push({ id: newId(), t: 'route', pts });
  const box = (x, y, w, h) => Wl([[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]], 10);
  if (key === 'oficina') {
    box(60, 60, 820, 560);
    A('Recepción', 'oficina', 60, 420, 260, 200);
    A('Oficinas', 'oficina', 60, 60, 480, 240);
    A('Sala de reuniones', 'oficina', 540, 60, 340, 240);
    A('Pasillo', 'pasillo', 60, 300, 820, 120);
    A('Baños', 'banos', 320, 420, 180, 200);
    A('Cocina / comedor', 'comedor', 500, 420, 220, 200);
    A('Archivo', 'bodega', 720, 420, 160, 200);
    A('Estacionamiento', 'estacionamiento', 940, 60, 220, 560);
    Wl([[60, 300], [380, 300]], 5); Wl([[440, 300], [880, 300]], 5); Wl([[60, 420], [140, 420]], 5); Wl([[200, 420], [880, 420]], 5);
    Wl([[540, 60], [540, 300]], 5); Wl([[320, 420], [320, 620]], 5); Wl([[500, 420], [500, 620]], 5); Wl([[720, 420], [720, 620]], 5);
    D(380, 300, 60); D(140, 420, 60); D(880, 340, 60, 90); D(160, 620, 70, 180);
    S('e_salida_der', 850, 380); S('e_salida_izq', 200, 590);
    S('e_punto', 1110, 570, 44);
    R([[300, 360], [860, 360], [1000, 360], [1080, 500]]);
  } else if (key === 'galpon') {
    box(60, 60, 860, 560);
    A('Bodega', 'bodega', 60, 60, 540, 340);
    A('Área de carga', 'carga', 600, 60, 320, 340);
    A('Oficinas', 'oficina', 60, 400, 280, 220);
    A('Baños y vestidores', 'banos', 340, 400, 160, 220);
    A('Comedor', 'comedor', 500, 400, 200, 220);
    A('Sala eléctrica', 'electrico', 700, 400, 220, 220);
    A('Patio de maniobras', 'patio', 960, 60, 220, 360);
    A('Estacionamiento', 'estacionamiento', 960, 440, 220, 180);
    Wl([[60, 400], [180, 400]], 5); Wl([[240, 400], [920, 400]], 5); Wl([[340, 400], [340, 620]], 5); Wl([[500, 400], [500, 620]], 5); Wl([[700, 400], [700, 620]], 5);
    D(920, 140, 120, 90); D(180, 400, 60); D(120, 620, 60, 180);
    S('e_salida_der', 890, 300); S('e_salida_izq', 150, 590);
    S('e_punto', 1130, 580, 44);
    R([[330, 330], [880, 330], [1000, 330], [1100, 510]]);
  } else if (key === 'taller') {
    box(60, 60, 860, 560);
    A('Taller mecánico', 'taller', 60, 60, 520, 330);
    A('Zona de soldadura', 'soldadura', 580, 60, 340, 200);
    A('Pañol de herramientas', 'bodega', 580, 260, 340, 130);
    A('Oficina', 'oficina', 60, 390, 240, 230);
    A('Baños y vestidores', 'banos', 300, 390, 180, 230);
    A('Comedor', 'comedor', 480, 390, 220, 230);
    A('Sala eléctrica', 'electrico', 700, 390, 220, 230);
    A('Patio', 'patio', 960, 60, 220, 560);
    Wl([[580, 60], [580, 140]], 5); Wl([[580, 200], [580, 390]], 5); Wl([[580, 260], [920, 260]], 5);
    Wl([[60, 390], [150, 390]], 5); Wl([[210, 390], [920, 390]], 5); Wl([[300, 390], [300, 620]], 5); Wl([[480, 390], [480, 620]], 5); Wl([[700, 390], [700, 620]], 5);
    D(920, 120, 110, 90); D(150, 390, 60); D(580, 140, 60, 90);
    S('e_salida_der', 890, 280); S('e_punto', 1130, 570, 44);
    R([[300, 320], [880, 320], [1000, 320], [1100, 500]]);
  } else {
    Wl([[40, 40], [1160, 40], [1160, 760], [40, 760], [40, 40]], 6);
    A('Instalación de faena', 'oficina', 60, 60, 300, 180);
    A('Comedor', 'comedor', 60, 240, 180, 140);
    A('Baños químicos', 'banos', 240, 240, 120, 140);
    A('Bodega de materiales', 'bodega', 60, 400, 300, 160);
    A('Zona de acopio', 'bodega', 380, 560, 360, 180);
    A('Edificio en construcción', 'obra', 420, 80, 460, 400);
    A('Área de grúa', 'obra', 900, 80, 240, 240);
    A('Acceso vehicular', 'patio', 760, 520, 380, 220);
    A('Punto de encuentro', 'patio', 60, 600, 280, 140);
    D(300, 760, 80, 180);
    S('e_punto', 300, 700, 46);
    S('a_carga', 1020, 200, 40);
    R([[650, 280], [650, 500], [360, 500], [290, 640]]);
  }
  return { v: 1, w: 1200, h: 800, grid: 20, title: '', responsible: '', participation: '', bg: null, items };
}

export function emptyDoc() {
  return { v: 1, w: 1200, h: 800, grid: 20, title: '', responsible: '', participation: '', bg: null, items: [] };
}

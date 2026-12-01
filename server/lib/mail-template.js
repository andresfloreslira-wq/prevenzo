// Diseño común de todos los correos de Prevenzo: cabecera con el logo, franja de color según el tipo
// de aviso, ícono, título, contenido ordenado (datos en tabla, listas, botones) y pie.
// Compatible con Gmail, Outlook y celulares (tablas e estilos en línea, sin SVG ni CSS externo).

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const APP = () => String(process.env.HSEQ_APP_URL || 'https://app.prevenzo.cl').replace(/\/$/, '');

export const BRAND = { green: '#1c5a4c', teal: '#4cc3a0', orange: '#f28c28', ink: '#17211e', muted: '#5b6b66', bg: '#eef3f1' };

// Color, ícono y etiqueta según el tipo de correo.
const TONES = {
  exito: { color: '#1f9d5b', soft: '#e3f6ec', icon: '✅', label: 'Listo' },
  info: { color: '#1c5a4c', soft: '#e2f7f0', icon: '🔔', label: 'Aviso' },
  dinero: { color: '#1f5fa8', soft: '#e6effa', icon: '💳', label: 'Pagos' },
  alerta: { color: '#d97706', soft: '#fff3dc', icon: '⚠️', label: 'Atención' },
  urgente: { color: '#c0392b', soft: '#fde8e6', icon: '🚨', label: 'Urgente' },
  regalo: { color: '#f28c28', soft: '#fff1e3', icon: '🎁', label: 'Para ti' },
  firma: { color: '#6b4fbb', soft: '#efeafb', icon: '✍️', label: 'Contrato' },
  seguridad: { color: '#0f2a4a', soft: '#e7ecf3', icon: '🔐', label: 'Seguridad' },
  agenda: { color: '#0e7490', soft: '#e0f4f8', icon: '📅', label: 'Agenda' },
  informe: { color: '#1c5a4c', soft: '#e2f7f0', icon: '📊', label: 'Informe' },
};
const KIND_TONE = {
  bienvenida: 'exito', suscripcion: 'exito', recuperar: 'seguridad', seguridad: 'seguridad', 'contrato-codigo': 'seguridad',
  cobro: 'dinero', implementacion: 'dinero', contrato: 'firma', 'codigo-bienvenida': 'regalo', 'codigo-recordatorio': 'regalo',
  capacidad: 'alerta', migrar: 'urgente', planificar: 'alerta', lleno: 'urgente', agenda: 'agenda', hoy: 'agenda', siguiente: 'agenda',
  'informe-cliente': 'informe', cotizacion: 'informe', sugerencia: 'info', aviso: 'info', cphs: 'info', prueba: 'exito',
};
export const toneFor = (kind, subject = '') => {
  if (TONES[kind]) return TONES[kind];
  if (KIND_TONE[kind]) return TONES[KIND_TONE[kind]];
  const s = subject.toLowerCase();
  if (/vencid|suspend|rechaz|crític|critic|urgente|accidente/.test(s)) return TONES.urgente;
  if (/vence|atraso|pendiente|recordatorio|atención/.test(s)) return TONES.alerta;
  if (/pago|cobro|factura/.test(s)) return TONES.dinero;
  if (/código|contraseña|verificación/.test(s)) return TONES.seguridad;
  return TONES.info;
};

export const button = (href, label, color = BRAND.orange) => `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:22px auto"><tr><td style="border-radius:999px;background:${color}">
<a href="${esc(href)}" style="display:inline-block;padding:13px 28px;font:700 15px Inter,'Segoe UI',Roboto,Arial,sans-serif;color:#ffffff;text-decoration:none;border-radius:999px">${esc(label)}</a></td></tr></table>`;

// Caja destacada (por ejemplo, un código de descuento o de verificación).
export const codeBox = (code, caption = '') => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:16px 0"><tr><td align="center" style="background:#fff7ec;border:2px dashed ${BRAND.orange};border-radius:14px;padding:16px">
${caption ? `<div style="font-size:12px;font-weight:700;letter-spacing:.08em;color:${BRAND.muted};text-transform:uppercase">${esc(caption)}</div>` : ''}
<div style="font:800 ${String(code).length > 10 ? 22 : 30}px/1.2 Consolas,'Courier New',monospace;letter-spacing:.12em;color:${BRAND.green};margin-top:4px">${esc(code)}</div></td></tr></table>`;

const isUrl = (s) => /^https?:\/\/\S+$/.test(s.trim());
const linkify = (s) => esc(s).replace(/https?:\/\/[^\s<]+/g, (u) => `<a href="${u}" style="color:${BRAND.green};font-weight:600;word-break:break-all">${u.length > 60 ? `${u.slice(0, 57)}…` : u}</a>`);
const buttonLabel = (url, prev) => {
  if (/restablecer|crear.*contraseña/i.test(url + prev)) return 'Crear mi contraseña';
  if (/suscribir/.test(url)) return 'Usar mi código';
  if (/firmar\.html/.test(url)) return 'Revisar y firmar';
  if (/manual/.test(url)) return 'Abrir el manual';
  if (/flow\.cl|pago|#\/config/.test(url)) return 'Ver y pagar';
  if (/unsub|baja/.test(url)) return null;
  return 'Abrir en Prevenzo';
};

// Convierte un texto simple en HTML ordenado: párrafos, listas, "Dato: valor" en tabla y enlaces como botón.
export function textToHtml(text, { tone = TONES.info } = {}) {
  const blocks = String(text ?? '').replace(/\r/g, '').trim().split(/\n{2,}/);
  const out = [];
  let buttons = 0;
  for (const block of blocks) {
    const lines = block.split('\n').map((l) => l.trimEnd()).filter((l) => l.trim());
    if (!lines.length) continue;
    // Bloque de un solo enlace (o "Texto:\nURL") → botón.
    const last = lines[lines.length - 1];
    if (isUrl(last) && lines.length <= 2 && buttons < 2) {
      const lead = lines.length === 2 ? lines[0] : '';
      const label = buttonLabel(last, lead);
      if (lead) out.push(`<p style="margin:14px 0 0">${linkify(lead)}</p>`);
      if (label) { out.push(button(last.trim(), label, buttons ? BRAND.green : BRAND.orange)); buttons += 1; } else out.push(`<p style="font-size:12px;color:${BRAND.muted}">${linkify(last)}</p>`);
      continue;
    }
    // Un código suelto (verificación, descuento) → caja destacada.
    if (lines.length === 1 && /^[A-Z0-9][A-Z0-9-]{3,23}$/.test(lines[0].trim()) && /\d/.test(lines[0])) { out.push(codeBox(lines[0].trim(), /^\d+$/.test(lines[0].trim()) ? 'Tu código' : '')); continue; }
    // Listas con guion o viñeta.
    if (lines.every((l) => /^\s*([-•*]|\d+\.)\s+/.test(l))) {
      out.push(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:10px 0">${lines.map((l) => `<tr><td width="22" valign="top" style="color:${tone.color};font-weight:800;padding:3px 0">•</td><td style="padding:3px 0">${linkify(l.replace(/^\s*([-•*]|\d+\.)\s+/, ''))}</td></tr>`).join('')}</table>`);
      continue;
    }
    // Varias líneas "Dato: valor" → tabla de datos.
    const kv = lines.map((l) => l.match(/^([^:\n]{2,32}):\s+(.+)$/));
    if (lines.length >= 2 && kv.every(Boolean) && !lines.some(isUrl)) {
      out.push(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:12px 0;border:1px solid #dfe7e4;border-radius:12px;border-collapse:separate;overflow:hidden">${kv.map((m, i) => `<tr><td style="padding:9px 12px;background:${i % 2 ? '#ffffff' : '#f6f9f8'};color:${BRAND.muted};font-size:13px;width:38%">${esc(m[1])}</td><td style="padding:9px 12px;background:${i % 2 ? '#ffffff' : '#f6f9f8'};font-weight:600">${linkify(m[2])}</td></tr>`).join('')}</table>`);
      continue;
    }
    out.push(`<p style="margin:12px 0">${lines.map(linkify).join('<br>')}</p>`);
  }
  return out.join('\n');
}

// Plantilla completa.
export function emailLayout({ title, intro = '', body = '', tone = TONES.info, footer = '', preheader = '', org = '' }) {
  const app = APP();
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(title)}</title></head>
<body style="margin:0;padding:0;background:${BRAND.bg};font-family:Inter,'Segoe UI',Roboto,Arial,sans-serif;color:${BRAND.ink}" data-pz-mail="1">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(preheader || intro || title)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${BRAND.bg};padding:24px 10px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:580px;background:#ffffff;border-radius:20px;overflow:hidden;box-shadow:0 6px 24px rgba(23,33,30,.08)">
<tr><td style="background:${BRAND.green};background-image:linear-gradient(135deg,#1c5a4c 0%,#13443a 100%);padding:22px 26px">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
    <td width="60" valign="middle"><a href="https://prevenzo.cl"><img src="${app}/mail-logo.png" width="52" height="52" alt="Prevenzo" style="display:block;border:0;width:52px;height:52px"></a></td>
    <td valign="middle" style="padding-left:12px"><div style="font:800 24px/1 Inter,'Segoe UI',Roboto,Arial,sans-serif;letter-spacing:.08em;color:#ffffff">PREVENZO</div>
      <div style="font:700 13px/1.4 Inter,'Segoe UI',Roboto,Arial,sans-serif;color:${BRAND.orange};margin-top:4px">Prevención que se ve.</div></td>
    <td align="right" valign="middle"><span style="display:inline-block;background:rgba(255,255,255,.14);color:#ffffff;font:700 11px Inter,'Segoe UI',Roboto,Arial,sans-serif;letter-spacing:.06em;text-transform:uppercase;padding:6px 10px;border-radius:999px">${tone.icon} ${esc(tone.label)}</span></td>
  </tr></table></td></tr>
<tr><td style="height:6px;line-height:6px;font-size:0;background:${tone.color}">&nbsp;</td></tr>
<tr><td style="padding:26px 28px 6px">
  <table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="background:${tone.soft};border-radius:14px;width:52px;height:52px;text-align:center;font-size:26px;line-height:52px">${tone.icon}</td></tr></table>
  ${org ? `<div style="margin-top:14px;font:700 12px Inter,'Segoe UI',Roboto,Arial,sans-serif;letter-spacing:.06em;color:${BRAND.muted};text-transform:uppercase">${esc(org)}</div>` : ''}
  <h1 style="margin:${org ? 4 : 14}px 0 6px;font:800 22px/1.3 Inter,'Segoe UI',Roboto,Arial,sans-serif;color:${tone.color === TONES.info.color ? BRAND.green : tone.color}">${esc(title)}</h1>
  ${intro ? `<p style="margin:0 0 6px;font-size:15px;color:${BRAND.muted}">${esc(intro)}</p>` : ''}
</td></tr>
<tr><td style="padding:4px 28px 18px;font-size:15px;line-height:1.6">${body}</td></tr>
<tr><td style="padding:0 28px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td style="border-top:1px solid #e3ebe8;height:1px;font-size:0;line-height:0">&nbsp;</td></tr></table></td></tr>
<tr><td style="padding:16px 28px 24px;text-align:center;color:${BRAND.muted};font-size:12px;line-height:1.6">
  ${footer ? `${footer}<br>` : ''}
  <a href="${app}" style="color:${BRAND.green};font-weight:700;text-decoration:none">app.prevenzo.cl</a> · <a href="https://prevenzo.cl" style="color:${BRAND.green};text-decoration:none">prevenzo.cl</a> · <a href="mailto:ventas@prevenzo.cl" style="color:${BRAND.green};text-decoration:none">ventas@prevenzo.cl</a><br>
  Correo automático de Prevenzo · un producto de AFL Solutions SpA.</td></tr>
</table>
<div style="font-size:11px;color:#9aa5a1;padding:14px 10px 0;font-family:Inter,'Segoe UI',Roboto,Arial,sans-serif">🦺 Trabaja seguro, vuelve a casa.</div>
</td></tr></table></body></html>`;
}

// Arma el correo a partir de lo que llega a queueMail: si solo hay texto, lo ordena; si hay HTML
// "suelto" lo pone dentro del diseño; si ya es un documento completo (p. ej. una cotización), lo deja igual.
export function decorate({ subject, text, html, kind }) {
  const tone = toneFor(kind, subject);
  if (html && /data-pz-mail|<html[\s>]/i.test(html)) return html;
  const raw = String(text ?? '').trim();
  // Saludo como introducción y el resto como cuerpo.
  const [first, ...rest] = raw.split(/\n{2,}/);
  const greeting = /^(hola|estimad|¡hola)/i.test(first ?? '') && first.length < 80;
  const signature = /\n*(Prevenzo · prevención que se ve|— Prevenzo|Prevenzo)\s*$/;
  const bodyText = (greeting ? rest.join('\n\n') : raw).replace(signature, '');
  return emailLayout({
    title: subject, tone, preheader: bodyText.slice(0, 120),
    intro: greeting ? first.replace(/:$/, '') : '',
    body: html || textToHtml(bodyText, { tone }),
  });
}

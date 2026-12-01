// Correo de los avisos automáticos con la imagen de la empresa: su logo y nombre en la cabecera, el
// estado del aviso, los datos en tabla, la acción que se espera de quien lo recibe y un botón a Prevenzo.
// Diseño sobrio para uso corporativo (sin emojis), compatible con Gmail, Outlook y celulares:
// tablas y estilos en línea, sin CSS externo ni SVG.

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const INK = '#0e1f1a';
const MUTED = '#5d6d68';
const LINE = '#e2e8e5';
const BRAND = '#13705c';
const FONT = "Inter,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const FONT_DISPLAY = "'Plus Jakarta Sans',Inter,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

const LEVELS = {
  urgente: { color: '#b42318', soft: '#fef3f2' },
  alerta: { color: '#b54708', soft: '#fffaeb' },
  accion: { color: '#175cd3', soft: '#eff8ff' },
  info: { color: BRAND, soft: '#e2f3ed' },
  ok: { color: '#11795a', soft: '#e3f6ee' },
};

// Qué es cada aviso, qué datos trae su texto (separados por " · ") y qué se espera de quien lo recibe.
const TOPICS = {
  ast_authorization: { label: 'AST por autorizar', level: 'accion', fields: ['Obra'], action: 'Revisa la AST y autorízala o recházala. La cuadrilla no puede iniciar el trabajo hasta que esté autorizada.' },
  ast_pending_auth_cutoff: { label: 'AST sin autorizar', level: 'alerta', fields: [], action: 'Hay una AST pendiente después de la hora de corte. Revísala y resuélvela ahora.' },
  ast_authorized: { label: 'AST autorizada', level: 'ok', fields: [], action: '' },
  ast_rejected: { label: 'AST rechazada', level: 'urgente', fields: [], action: 'Corrige la AST y emite una nueva antes de trabajar.' },
  ast_location: { label: 'Cambio de sector', level: 'info', fields: ['Obra'], action: 'Verifica que la AST siga siendo válida para el nuevo sector.' },
  daily_charla_missing: { label: 'Falta charla del día', level: 'alerta', fields: [], action: 'Realiza la charla de 5 minutos y regístrala con las firmas de la cuadrilla.' },
  shift_missing_records: { label: 'Turno sin registros', level: 'alerta', fields: [], action: 'Hay personal en turno sin charla o sin AST vigente. Regulariza antes de que siga trabajando.' },
  daily_ast_missing: { label: 'Falta AST del día', level: 'alerta', fields: [], action: 'Ningún trabajo debe iniciarse sin AST vigente. Emítela antes de continuar.' },
  finding_due: { label: 'Acción por vencer', level: 'alerta', fields: ['Hallazgo', 'Obra', 'Plazo'], action: 'Ejecuta la acción correctiva y registra el cierre con evidencia antes del plazo.' },
  finding_overdue: { label: 'Acción vencida', level: 'urgente', fields: ['Hallazgo', 'Obra', 'Plazo'], action: 'La acción está fuera de plazo. Ciérrala con evidencia o informa a Prevención de Riesgos.' },
  finding_verify: { label: 'Cierre por verificar', level: 'accion', fields: ['Hallazgo', 'Obra'], action: 'Revisa la evidencia del cierre y apruébalo o recházalo.' },
  doc_expiring: { label: 'Documento por vencer', level: 'alerta', fields: ['Trabajador', 'Vigencia'], action: 'Actualiza el documento para que el trabajador siga habilitado.' },
  doc_expired: { label: 'Documento vencido', level: 'urgente', fields: ['Trabajador', 'Vigencia'], action: 'El trabajador no está habilitado hasta que se actualice el documento.' },
  inspection_due: { label: 'Inspección programada', level: 'accion', fields: ['Checklist', 'Obra'], action: 'Realiza la inspección en la fecha programada y regístrala en Prevenzo.' },
  permit_expiring: { label: 'Permiso por terminar', level: 'alerta', fields: ['Obra'], action: 'Cierra el permiso de trabajo o renuévalo antes de que termine.' },
  permit_expired: { label: 'Permiso vencido', level: 'urgente', fields: ['Obra'], action: 'El permiso terminó sin cerrarse. Ciérralo o renuévalo de inmediato.' },
  test: { label: 'Prueba de configuración', level: 'ok', fields: [], action: '' },
};

const fallbackTopic = (topic, title) => {
  if (/^emergency_|accident|accidente/i.test(`${topic} ${title}`)) return { label: 'Aviso urgente', level: 'urgente', fields: [], action: '' };
  return { label: 'Aviso', level: 'info', fields: [], action: '' };
};

const fmtDate = (d) => d.toLocaleDateString('es-CL', { day: '2-digit', month: 'long', year: 'numeric', timeZone: 'America/Santiago' });

// Separa el texto del aviso en datos con nombre (según el tipo) y el detalle restante.
export function splitBody(body, fields) {
  const parts = String(body ?? '').split(' · ').map((p) => p.trim()).filter(Boolean);
  const rows = [];
  let i = 0;
  for (; i < fields.length && i < parts.length; i += 1) {
    if (parts[i].length > 140) break;
    rows.push([fields[i], parts[i]]);
  }
  return { rows, rest: parts.slice(i).join(' · ') };
}

/**
 * HTML del correo de un aviso.
 * @param {{ topic?: string, title: string, body: string, link?: string|null }} n
 * @param {{ appUrl?: string, org?: { id?: string, name?: string, hasLogo?: boolean }, now?: Date }} opts
 */
export function alertEmail(n, { appUrl = '', org = {}, now = new Date() } = {}) {
  const meta = TOPICS[n.topic] ?? fallbackTopic(n.topic ?? '', n.title);
  const lv = LEVELS[meta.level] ?? LEVELS.info;
  const base = String(appUrl || '').replace(/\/$/, '');
  const href = base ? `${base}/${n.link ?? ''}` : null;
  const orgName = org.name || '';
  const logoSrc = org.logoUrl || (base && org.id && org.hasLogo ? `${base}/api/public/org-logo/${encodeURIComponent(org.id)}` : null);
  const logo = logoSrc
    ? `<table role="presentation" cellpadding="0" cellspacing="0"><tr><td valign="middle"><img src="${esc(logoSrc)}" alt="${esc(orgName)}" height="48" style="display:block;border:0;height:48px;width:auto;max-width:160px"></td>${orgName ? `<td valign="middle" style="padding-left:12px;font:800 15px/1.25 ${FONT_DISPLAY};color:${INK};max-width:220px">${esc(orgName)}</td>` : ''}</tr></table>`
    : `<div style="font:800 17px/1.3 ${FONT_DISPLAY};color:${INK}">${esc(orgName || 'Prevenzo')}</div>`;
  const { rows, rest } = splitBody(n.body, meta.fields);

  const table = rows.length
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:separate;border-spacing:0;margin:22px 0 4px;border:1px solid ${LINE};border-radius:12px;overflow:hidden">
${rows.map(([k, v], i) => `<tr><td style="padding:12px 16px;${i ? `border-top:1px solid ${LINE};` : ''}background:#f7f9f8;width:34%;font:600 12px/1.4 ${FONT};color:${MUTED}">${esc(k)}</td><td style="padding:12px 16px;${i ? `border-top:1px solid ${LINE};` : ''}font:600 14px/1.5 ${FONT};color:${INK}">${esc(v)}</td></tr>`).join('\n')}
</table>` : '';
  const detail = rest ? `<p style="margin:18px 0 0;font:400 15px/1.65 ${FONT};color:#2b3a36">${esc(rest)}</p>` : '';
  const action = meta.action
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:22px 0 0"><tr><td style="border-radius:12px;background:${lv.soft};padding:14px 18px;border-left:4px solid ${lv.color}">
<div style="font:700 11px/1.4 ${FONT};color:${lv.color};text-transform:uppercase;letter-spacing:.06em">Acción requerida</div>
<div style="font:500 14px/1.55 ${FONT};color:${INK};margin-top:3px">${esc(meta.action)}</div></td></tr></table>` : '';
  const button = href
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:26px 0 6px"><tr><td style="background:${BRAND};border-radius:10px;box-shadow:0 4px 12px rgba(19,112,92,.28)">
<a href="${esc(href)}" style="display:inline-block;padding:13px 28px;font:700 15px ${FONT};color:#ffffff;text-decoration:none;border-radius:10px">Revisar en Prevenzo &rarr;</a></td></tr></table>
<div style="font:400 12px/1.5 ${FONT};color:${MUTED};margin-top:10px">¿No funciona el botón? Copia este enlace:<br><a href="${esc(href)}" style="color:${BRAND};word-break:break-all">${esc(href)}</a></div>` : '';

  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light"><title>${esc(n.title)}</title></head>
<body style="margin:0;padding:0;background:#f3f6f5" data-pz-mail="1">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(`${meta.label}: ${n.body}`.slice(0, 140))}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f6f5;padding:32px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px">
<tr><td style="padding:0 4px 14px">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
    <td valign="middle">${logo}</td>
    <td align="right" valign="middle" style="font:600 11px/1.5 ${FONT};color:${MUTED};letter-spacing:.04em">SISTEMA DE GESTIÓN SST<br><span style="font-weight:500;letter-spacing:0">${esc(fmtDate(now))}</span></td>
  </tr></table></td></tr>
<tr><td style="background:#ffffff;border:1px solid ${LINE};border-radius:16px;box-shadow:0 8px 24px rgba(15,35,30,.08);overflow:hidden">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
  <tr><td style="height:5px;line-height:5px;font-size:0;background:${lv.color};border-radius:16px 16px 0 0">&nbsp;</td></tr>
  <tr><td style="padding:28px 32px 8px">
    <span style="display:inline-block;padding:5px 12px 5px 10px;border-radius:999px;background:${lv.soft};color:${lv.color};font:700 12px/1.3 ${FONT}"><span style="display:inline-block;width:7px;height:7px;border-radius:50%;background:${lv.color};vertical-align:1px;margin-right:6px"></span>${esc(meta.label)}</span>
    <h1 style="margin:16px 0 0;font:800 22px/1.3 ${FONT_DISPLAY};letter-spacing:-.01em;color:${INK}">${esc(n.title)}</h1>
    ${table}${detail}${action}${button}
  </td></tr>
  <tr><td style="height:24px;line-height:24px;font-size:0">&nbsp;</td></tr>
  </table>
</td></tr>
<tr><td style="padding:20px 8px 0;font:400 12px/1.6 ${FONT};color:${MUTED};text-align:center">
  ${orgName ? `<b style="color:${INK}">${esc(orgName)}</b> · Prevención de Riesgos<br>` : ''}
  Aviso automático del sistema de gestión de seguridad y salud en el trabajo. No respondas este correo.<br>
  Para dejar de recibir avisos por correo: Prevenzo → Configuración → Mi cuenta.
  <table role="presentation" cellpadding="0" cellspacing="0" align="center" style="margin:16px auto 0"><tr>
    <td style="font:500 11px ${FONT};color:#98a29f;padding-right:8px">Enviado con</td>
    <td>${base ? `<a href="https://prevenzo.cl"><img src="${esc(`${base}/mail-logo.png`)}" width="22" height="22" alt="Prevenzo" style="display:block;border:0;width:22px;height:22px;border-radius:6px"></a>` : ''}</td>
    <td style="font:700 12px ${FONT_DISPLAY};color:#5d6d68;padding-left:6px">Prevenzo</td>
    <td style="font:400 11px ${FONT};color:#98a29f;padding-left:6px">· Prevención que se ve</td>
  </tr></table>
</td></tr>
</table>
</td></tr></table></body></html>`;
}

// Texto plano equivalente (para clientes de correo sin HTML).
export function alertText(n, { appUrl = '', org = {} } = {}) {
  const meta = TOPICS[n.topic] ?? fallbackTopic(n.topic ?? '', n.title);
  const { rows, rest } = splitBody(n.body, meta.fields);
  const base = String(appUrl || '').replace(/\/$/, '');
  return [
    org.name ? `${org.name} · Sistema de Gestión SST` : 'Sistema de Gestión SST',
    '',
    `[${meta.label.toUpperCase()}] ${n.title}`,
    '',
    ...rows.map(([k, v]) => `${k}: ${v}`),
    ...(rest ? ['', rest] : []),
    ...(meta.action ? ['', `Acción requerida: ${meta.action}`] : []),
    ...(base ? ['', `Revisar en Prevenzo: ${base}/${n.link ?? ''}`] : []),
    '',
    'Aviso automático. No respondas este correo.',
  ].join('\n');
}

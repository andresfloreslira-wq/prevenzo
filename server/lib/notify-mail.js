// Correo de los avisos automáticos con la imagen de la empresa: su logo y nombre en la cabecera, el
// estado del aviso, los datos en tabla, la acción que se espera de quien lo recibe y un botón a Prevenzo.
// Diseño sobrio para uso corporativo (sin emojis), compatible con Gmail, Outlook y celulares:
// tablas y estilos en línea, sin CSS externo ni SVG.

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const INK = '#1d2624';
const MUTED = '#5f6d69';
const LINE = '#dde4e2';
const BRAND = '#1c5a4c';

const LEVELS = {
  urgente: { color: '#b42318', soft: '#fef3f2' },
  alerta: { color: '#b54708', soft: '#fffaeb' },
  accion: { color: '#175cd3', soft: '#eff8ff' },
  info: { color: BRAND, soft: '#ecf6f3' },
  ok: { color: '#067647', soft: '#ecfdf3' },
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
  const logo = base && org.id && org.hasLogo
    ? `<img src="${esc(`${base}/api/public/org-logo/${encodeURIComponent(org.id)}`)}" alt="${esc(orgName)}" height="44" style="display:block;border:0;height:44px;width:auto;max-width:200px">`
    : `<div style="font:700 16px/1.3 Arial,Helvetica,sans-serif;color:${BRAND}">${esc(orgName || 'Prevenzo')}</div>`;
  const { rows, rest } = splitBody(n.body, meta.fields);

  const table = rows.length
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:18px 0 4px;border:1px solid ${LINE}">
${rows.map(([k, v]) => `<tr><td style="padding:10px 14px;border-bottom:1px solid ${LINE};background:#f7f9f8;width:34%;font:600 12px/1.4 Arial,Helvetica,sans-serif;color:${MUTED};text-transform:uppercase;letter-spacing:.04em">${esc(k)}</td><td style="padding:10px 14px;border-bottom:1px solid ${LINE};font:600 14px/1.5 Arial,Helvetica,sans-serif;color:${INK}">${esc(v)}</td></tr>`).join('\n')}
</table>` : '';
  const detail = rest ? `<p style="margin:16px 0 0;font:400 14px/1.6 Arial,Helvetica,sans-serif;color:${INK}">${esc(rest)}</p>` : '';
  const action = meta.action
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:20px 0 0"><tr><td style="border-left:4px solid ${lv.color};background:${lv.soft};padding:12px 16px">
<div style="font:700 11px/1.4 Arial,Helvetica,sans-serif;color:${lv.color};text-transform:uppercase;letter-spacing:.06em">Acción requerida</div>
<div style="font:400 14px/1.5 Arial,Helvetica,sans-serif;color:${INK};margin-top:2px">${esc(meta.action)}</div></td></tr></table>` : '';
  const button = href
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:24px 0 8px"><tr><td style="background:${BRAND};border-radius:6px">
<a href="${esc(href)}" style="display:inline-block;padding:12px 26px;font:700 14px Arial,Helvetica,sans-serif;color:#ffffff;text-decoration:none;border-radius:6px">Revisar en Prevenzo</a></td></tr></table>
<div style="font:400 12px/1.5 Arial,Helvetica,sans-serif;color:${MUTED}">Si el botón no funciona, copia este enlace en tu navegador:<br><a href="${esc(href)}" style="color:${BRAND};word-break:break-all">${esc(href)}</a></div>` : '';

  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(n.title)}</title></head>
<body style="margin:0;padding:0;background:#f2f4f3" data-pz-mail="1">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(`${meta.label}: ${n.body}`.slice(0, 140))}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f2f4f3;padding:28px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border:1px solid ${LINE};border-radius:8px;overflow:hidden">
<tr><td style="padding:20px 28px">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
    <td valign="middle">${logo}</td>
    <td align="right" valign="middle" style="font:600 11px/1.5 Arial,Helvetica,sans-serif;color:${MUTED};text-transform:uppercase;letter-spacing:.06em">Sistema de Gestión SST<br><span style="font-weight:400;text-transform:none;letter-spacing:0">${esc(fmtDate(now))}</span></td>
  </tr></table></td></tr>
<tr><td style="height:4px;line-height:4px;font-size:0;background:${lv.color}">&nbsp;</td></tr>
<tr><td style="padding:26px 28px 8px">
  <span style="display:inline-block;padding:4px 10px;border-radius:4px;background:${lv.soft};color:${lv.color};font:700 11px/1.4 Arial,Helvetica,sans-serif;text-transform:uppercase;letter-spacing:.06em">${esc(meta.label)}</span>
  <h1 style="margin:14px 0 0;font:700 20px/1.35 Arial,Helvetica,sans-serif;color:${INK}">${esc(n.title)}</h1>
  ${table}${detail}${action}${button}
</td></tr>
<tr><td style="padding:22px 28px 26px">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td style="border-top:1px solid ${LINE};padding-top:16px;font:400 11px/1.6 Arial,Helvetica,sans-serif;color:${MUTED}">
  ${orgName ? `<b style="color:${INK}">${esc(orgName)}</b> · Prevención de Riesgos<br>` : ''}
  Aviso automático del sistema de gestión de seguridad y salud en el trabajo. No respondas este correo.<br>
  Para dejar de recibir avisos por correo: Prevenzo → Configuración → Mi cuenta.
  </td></tr></table></td></tr>
</table>
<div style="padding:12px 10px 0;font:400 11px Arial,Helvetica,sans-serif;color:#98a29f">Enviado con <a href="https://prevenzo.cl" style="color:#98a29f">Prevenzo</a> · Prevención que se ve</div>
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

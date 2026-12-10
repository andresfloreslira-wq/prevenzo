// Plantilla HTML de informes imprimibles (A4). Todo valor externo pasa por esc().

export const esc = (value) =>
  String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const fmtDate = (iso) => {
  if (!iso) return '—';
  const [y, m, d] = String(iso).slice(0, 10).split('-');
  return `${d}-${m}-${y}`;
};

export const fmtDateTime = (iso) => {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString('es-CL', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Santiago' });
};

const CSS = `
:root{color-scheme:light}
*{box-sizing:border-box}
body{font:12px/1.45 "Segoe UI",system-ui,sans-serif;color:#17211e;margin:0;padding:24px;background:#fff}
header{display:flex;justify-content:space-between;align-items:center;gap:16px;border-bottom:3px solid #1c5a4c;padding-bottom:12px;margin-bottom:16px}
header img{max-height:56px;max-width:180px}
.logos{display:flex;gap:14px;align-items:center}
h1{font:700 22px/1.1 Bahnschrift,"Arial Narrow",sans-serif;text-transform:uppercase;margin:0}
.sub{color:#5b6b66;margin-top:2px}
table{border-collapse:collapse;width:100%;margin:8px 0 16px}
th{text-align:left;font-size:10px;text-transform:uppercase;letter-spacing:.06em;color:#5b6b66;border-bottom:1px solid #aab4b0;padding:6px}
td{border-bottom:1px solid #e0e5e2;padding:6px;vertical-align:top}
.pill{display:inline-block;padding:1px 7px;border-radius:3px;font-size:11px;font-weight:600}
.critico,.rojo{background:#f8dedb;color:#8f1d17}.grave,.amarillo{background:#fbe9c8;color:#7a4700}.leve,.verde{background:#dcefdf;color:#1f5a2b}
.photos{display:flex;flex-wrap:wrap;gap:6px;margin-top:4px}.photos figure{margin:0;max-width:170px}.photos img{height:90px;border:1px solid #ccd3d0;display:block}.photos figcaption{font-size:9px;color:#5b6b66;line-height:1.3}
.sig{height:44px;max-width:160px}
.meta{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:8px;margin-bottom:12px}
.meta div{border:1px solid #d5dbd8;padding:6px 8px}.meta b{display:block;font-size:10px;text-transform:uppercase;color:#5b6b66}
.bar{margin-bottom:16px}.bar button{padding:8px 14px;border:1px solid #1c5a4c;background:#1c5a4c;color:#fff;border-radius:4px;cursor:pointer;font:inherit}
footer{margin-top:24px;color:#5b6b66;font-size:10px}
.gps{display:flex;flex-wrap:wrap;gap:10px 14px;align-items:flex-start;margin:8px 0 16px;break-inside:avoid;page-break-inside:avoid;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.gps-map{position:relative;overflow:hidden;max-width:100%;flex:none;border:1px solid #aab4b0;border-radius:4px;background:#e8ece9 repeating-linear-gradient(0deg,transparent 0 31px,#dfe4e1 31px 32px),repeating-linear-gradient(90deg,transparent 0 31px,#dfe4e1 31px 32px)}
.gps-tile{position:absolute;width:256px;height:256px;max-width:none;border:0}
.gps-pin{position:absolute;width:24px;height:34px;filter:drop-shadow(0 1px 1px rgba(0,0,0,.4))}
.gps-acc{position:absolute;border-radius:50%;background:rgba(211,47,47,.15);border:1.5px solid rgba(211,47,47,.7)}
.gps-num{position:absolute;min-width:20px;height:20px;padding:0 3px;transform:translate(-50%,-50%);border-radius:10px;background:#d32f2f;color:#fff;border:1.5px solid #fff;box-shadow:0 0 0 1px #7f1010;font:700 10px/17px system-ui,sans-serif;text-align:center}
.gps-attr{position:absolute;right:0;bottom:0;background:rgba(255,255,255,.8);font-size:9px;padding:1px 4px;color:#333}
.gps-info{font-size:11px;line-height:1.5;min-width:180px}.gps-info b{display:block;font-size:10px;text-transform:uppercase;color:#5b6b66;letter-spacing:.04em}.gps-dms{color:#5b6b66}
.gps-none{color:#5b6b66;font-size:11px}.gps-inline{display:inline-block;font-size:10px;color:#5b6b66;margin-top:2px}
.alert{border:2px solid #8f1d17;background:#f8dedb;color:#8f1d17;padding:8px 10px;font-weight:700;margin:0 0 12px;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.signs{display:flex;flex-wrap:wrap;gap:24px;margin:12px 0 16px}.signs>div{min-width:200px;border-top:1px solid #aab4b0;padding-top:4px}.signs b{display:block;font-size:10px;text-transform:uppercase;color:#5b6b66}
.signs .sig{display:block;margin:4px 0}
ul.req{list-style:none;padding:0;margin:4px 0 16px}ul.req li{padding:3px 0;border-bottom:1px solid #e0e5e2}
table.ast td{font-size:11px}.muted{color:#5b6b66;font-size:10px}
img.sig{background:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact}
@media print{tr,img.sig,.signs>div,.meta>div{break-inside:avoid;page-break-inside:avoid}h3{break-after:avoid;page-break-after:avoid}thead{display:table-header-group}}
@media print{a[href^="https://www.google.com/maps"]{color:#17211e}}
@media print{.bar{display:none}body{padding:0}@page{size:A4;margin:14mm}}
`;

// client: { name, logo_data } del cliente u obra (p. ej. el cliente de un asesor): su logo sale junto al propio.
export function reportPage({ org, title, subtitle = '', body, client = null }) {
  const own = org.logo_data ? `<img src="${esc(org.logo_data)}" alt="Logo de ${esc(org.name)}">` : '';
  const cl = client?.logo_data ? `<img src="${esc(client.logo_data)}" alt="Logo de ${esc(client.name ?? 'cliente')}">` : '';
  const logo = own || cl ? `<div class="logos">${cl}${own}</div>` : '';
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} · ${esc(org.name)}</title><style>${CSS}</style></head><body>
<div class="bar"><button id="print" type="button">Imprimir o guardar como PDF</button></div>
<header><div><h1>${esc(title)}</h1><div class="sub">${esc(org.name)} · RUT ${esc(org.rut)}${subtitle ? ` · ${esc(subtitle)}` : ''}</div></div>${logo}</header>
${body}
<footer>Generado el ${esc(fmtDateTime(new Date().toISOString()))} con Prevenzo · prevenzo.cl</footer>
<script src="/report.js"></script></body></html>`;
}

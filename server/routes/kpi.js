// Indicadores ejecutivos: pantalla, informe para presentar (PDF) y Excel.
import { HttpError, Reply } from '../lib/http.js';
import { requireSite } from '../lib/queries.js';
import { executiveKpis } from '../lib/kpi-exec.js';
import { reportPage, esc, fmtDate } from '../lib/report-html.js';
import { toXlsx, XLSX_MIME } from '../lib/xlsx.js';

const P = { perm: 'dashboard.read' };
const MONTH = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const mLabel = (m) => `${MONTH[Number(m.slice(5)) - 1]} ${m.slice(2, 4)}`;
const COLORS = { ok: '#2c6b3a', warn: '#9a5b00', crit: '#b3261e', mute: '#5b6b66' };
const BG = { ok: '#dcefdf', warn: '#fbe9c8', crit: '#f8dedb', mute: '#e9edeb' };

function params(ctx) {
  const siteId = ctx.query.site ? requireSite(ctx, ctx.query.site).id : null;
  const months = Number(ctx.query.months ?? 12);
  if (![3, 6, 12, 24].includes(months)) throw new HttpError(400, 'El período no es válido.');
  return { siteId, months };
}
const fmtV = (k) => (k.value === null || k.value === undefined ? '—' : `${typeof k.value === 'number' ? k.value.toLocaleString('es-CL') : k.value}${k.unit}`);

// Barras SVG simples (sin dependencias) para el informe imprimible.
function bars(series, key, color, title) {
  const max = Math.max(1, ...series.map((s) => s[key] ?? 0));
  const w = 640; const h = 150; const bw = w / series.length;
  return `<figure style="margin:0 0 14px"><figcaption style="font-weight:600;margin-bottom:4px">${esc(title)}</figcaption><svg viewBox="0 0 ${w} ${h + 36}" width="100%" role="img" aria-label="${esc(title)}">
${series.map((s, i) => { const v = s[key] ?? 0; const bh = Math.round((v / max) * h); return `<rect x="${i * bw + 6}" y="${14 + h - bh}" width="${bw - 12}" height="${bh}" rx="3" fill="${color}"/><text x="${i * bw + bw / 2}" y="${11 + h - bh}" font-size="14" text-anchor="middle" fill="#17211e">${v || ''}</text><text x="${i * bw + bw / 2}" y="${h + 32}" font-size="13" text-anchor="middle" fill="#5b6b66">${mLabel(s.month)}</text>`; }).join('')}
</svg></figure>`;
}

export default function register(router) {
  router.add('GET', '/api/kpi', P, (ctx) => executiveKpis(ctx, params(ctx)));

  router.add('GET', '/api/reports/kpi', P, (ctx) => {
    const p = params(ctx);
    const k = executiveKpis(ctx, p);
    const org = ctx.db.prepare('SELECT * FROM organizations WHERE id = ?').get(ctx.user.org_id);
    const site = p.siteId ? ctx.db.prepare('SELECT name FROM sites WHERE id = ?').get(p.siteId).name : 'Todas las obras';
    const groups = [...new Set(k.kpis.map((x) => x.group))];
    const idxLight = k.index === null ? 'mute' : k.index >= 85 ? 'ok' : k.index >= 65 ? 'warn' : 'crit';
    const body = `
<style>.hero{display:flex;gap:18px;align-items:center;border:1px solid #d5dbd8;border-radius:10px;padding:14px;margin-bottom:14px}.idx{width:120px;height:120px;border-radius:50%;display:flex;flex-direction:column;align-items:center;justify-content:center;background:${BG[idxLight]};color:${COLORS[idxLight]};flex-shrink:0}.idx b{font:700 38px/1 Bahnschrift,sans-serif}.cards{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:12px}.card{border:1px solid #d5dbd8;border-left:5px solid;border-radius:6px;padding:8px 10px;break-inside:avoid}.card .v{font:700 24px/1.1 Bahnschrift,sans-serif}.card .l{font-size:11px;color:#5b6b66}.comp td:nth-child(2){width:180px}.cbar{background:#e9edeb;height:9px;border-radius:5px;overflow:hidden}.cbar i{display:block;height:100%;background:#1c5a4c}h3{margin:16px 0 6px;font:700 15px Bahnschrift,sans-serif;text-transform:uppercase;color:#1c5a4c}</style>
<div class="hero"><div class="idx"><b>${k.index ?? '—'}${k.index !== null ? '%' : ''}</b><span style="font-size:11px">cumplimiento</span></div>
<div><p style="font-size:14px;margin:0 0 6px"><b>Índice de cumplimiento en seguridad</b> · ${esc(site)} · ${fmtDate(k.period.from)} al ${fmtDate(k.period.to)}</p>
<p style="margin:0;color:#5b6b66">Promedio de los indicadores de gestión preventiva, personas, riesgos y cumplimiento legal y normativo. Verde ≥ meta · amarillo ≥ 70% de la meta · rojo bajo eso.</p>
${k.accidents ? `<p style="margin:6px 0 0"><b>${k.accidents.days_without ?? '—'}</b> días sin accidentes con tiempo perdido · ${k.accidents.lost_time} accidente(s) con tiempo perdido · ${k.accidents.serious} grave(s) o fatal(es) · ${k.accidents.incidents} incidente(s) reportados</p>` : ''}</div></div>
${groups.map((g) => `<h3>${esc(g)}</h3><div class="cards">${k.kpis.filter((x) => x.group === g).map((x) => `<div class="card" style="border-left-color:${COLORS[x.light]}"><div class="v" style="color:${COLORS[x.light]}">${esc(fmtV(x))}</div><div><b>${esc(x.label)}</b></div><div class="l">Meta: ${x.lower ? '≤' : '≥'} ${x.goal}${x.unit} · ${esc(x.help)}</div></div>`).join('')}</div>`).join('')}
${k.compliance.length ? `<h3>Cumplimiento legal y normativo</h3><table class="comp"><tbody>${k.compliance.map((c) => `<tr><td><b>${esc(c.label)}</b><br><span style="color:#5b6b66">${esc(c.detail)}</span></td><td><div class="cbar"><i style="width:${c.pct}%"></i></div></td><td><b>${c.pct}%</b></td></tr>`).join('')}</tbody></table>` : ''}
<h3>Actividad del período</h3>
<div class="meta"><div><b>Charlas</b>${k.activity.charlas}</div><div><b>Horas de capacitación</b>${k.activity.training_hours}</div><div><b>Inspecciones</b>${k.activity.inspections}</div><div><b>Hallazgos levantados</b>${k.activity.findings_created}</div><div><b>Hallazgos cerrados</b>${k.activity.findings_closed}</div><div><b>Abiertos (crít./grave/leve)</b>${k.activity.open_by_severity.critico} / ${k.activity.open_by_severity.grave} / ${k.activity.open_by_severity.leve}</div><div><b>Días promedio de cierre</b>${k.activity.avg_close_days ?? '—'}</div><div><b>Permisos de trabajo</b>${k.activity.permits}</div></div>
<h3>Tendencia mensual</h3><div style="display:grid;grid-template-columns:1fr 1fr;gap:16px">
${k.accidents ? bars(k.series, 'accidents', '#b3261e', 'Accidentes con tiempo perdido por mes') : ''}
${bars(k.series, 'charlas', '#1c5a4c', 'Charlas por mes')}
${bars(k.series, 'inspections', '#3d5a73', 'Inspecciones realizadas por mes')}
${bars(k.series, 'findings_closed', '#2c6b3a', 'Hallazgos cerrados por mes')}</div>
${k.accidents?.missing_hours?.length ? `<p style="color:#9a5b00">Faltan horas hombre de ${k.accidents.missing_hours.map(mLabel).join(', ')}: los índices de esos meses no se pudieron calcular.</p>` : ''}`;
    return new Reply(200, reportPage({ org, title: 'Indicadores de seguridad y cumplimiento', subtitle: `${site} · últimos ${p.months} meses`, body }), { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  });

  router.add('GET', '/api/kpi/excel', P, (ctx) => {
    const p = params(ctx);
    const k = executiveKpis(ctx, p);
    const sheets = [
      { name: 'Indicadores', title: `Indicadores de seguridad y cumplimiento · ${fmtDate(k.period.from)} al ${fmtDate(k.period.to)} · índice ${k.index ?? '—'}%`, header: ['Grupo', 'Indicador', 'Valor', 'Meta', 'Estado', 'Detalle'], rows: k.kpis.map((x) => [x.group, x.label, x.value ?? '', `${x.lower ? '≤' : '≥'} ${x.goal}${x.unit}`, { ok: 'Cumple', warn: 'En riesgo', crit: 'No cumple', mute: 'Sin datos' }[x.light], x.help]) },
      { name: 'Cumplimiento', title: 'Cumplimiento legal y normativo', header: ['Ámbito', 'Avance %', 'Detalle'], rows: k.compliance.map((c) => [c.label, c.pct, c.detail]) },
      { name: 'Mensual', title: 'Tendencia mensual', header: ['Mes', 'Accidentes c/t perdido', 'Índice de frecuencia', 'Charlas', 'Inspecciones', 'Hallazgos levantados', 'Hallazgos cerrados'], rows: k.series.map((s) => [s.month, s.accidents, s.frequency ?? '', s.charlas, s.inspections, s.findings_opened, s.findings_closed]) },
    ];
    return new Reply(200, toXlsx(sheets), { 'Content-Type': XLSX_MIME, 'Content-Disposition': `attachment; filename="Indicadores ${k.period.to}.xlsx"`, 'Cache-Control': 'no-store' });
  });
}

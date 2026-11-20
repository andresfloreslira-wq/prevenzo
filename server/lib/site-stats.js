// Visitas a prevenzo.cl: conteo diario anónimo por origen (utm_source / sitio de referencia) y campaña.
// No se guarda IP, cookies ni identificadores: solo totales por día.
const seen = new WeakSet();
export function ensureSiteStats(db) {
  if (seen.has(db)) return;
  db.exec(`CREATE TABLE IF NOT EXISTS site_visits (
    day TEXT NOT NULL, source TEXT NOT NULL, campaign TEXT NOT NULL, page TEXT NOT NULL, visits INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (day, source, campaign, page))`);
  seen.add(db);
}
const clean = (v, max = 40) => String(v ?? '').toLowerCase().normalize('NFKD').replace(/[^\w.\-]/g, '').slice(0, max);
export function classifySource({ utm_source: utm, referrer } = {}) {
  const u = clean(utm);
  if (u) return u;
  const r = String(referrer ?? '').toLowerCase();
  if (!r) return 'directo';
  if (/instagram/.test(r)) return 'instagram';
  if (/facebook|fb\.|l\.facebook/.test(r)) return 'facebook';
  if (/linkedin|lnkd/.test(r)) return 'linkedin';
  if (/google\./.test(r)) return 'google';
  if (/whatsapp|wa\.me/.test(r)) return 'whatsapp';
  if (/prevenzo\.cl/.test(r)) return 'directo';
  try { return clean(new URL(r).hostname.replace(/^www\./, ''), 30) || 'otro'; } catch { return 'otro'; }
}
export function recordVisit(db, body, day) {
  ensureSiteStats(db);
  const source = classifySource(body);
  const campaign = clean(body?.utm_campaign) || '-';
  const page = (String(body?.page ?? '/').split(/[?#]/)[0].replace(/[^\w/.\-]/g, '').slice(0, 60)) || '/';
  db.prepare(`INSERT INTO site_visits (day, source, campaign, page, visits) VALUES (?,?,?,?,1)
    ON CONFLICT (day, source, campaign, page) DO UPDATE SET visits = visits + 1`).run(day, source, campaign, page);
  return { source, campaign };
}
const addDays = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
export function siteStats(db, today, days = 30) {
  ensureSiteStats(db);
  const from = addDays(today, -(days - 1));
  // Pasos del formulario de prueba (/suscribir/...): no son visitas, son el embudo.
  const rows = db.prepare("SELECT day, source, campaign, SUM(visits) AS v FROM site_visits WHERE day >= ? AND page NOT LIKE '/suscribir/%' GROUP BY day, source, campaign").all(from);
  const steps = db.prepare("SELECT day, page, SUM(visits) AS v FROM site_visits WHERE day >= ? AND (page = '/suscribir' OR page LIKE '/suscribir/%') GROUP BY day, page").all(from);
  const step = (d, pg) => steps.filter((r) => (!d || r.day === d) && r.page === pg).reduce((n, r) => n + r.v, 0);
  const funnelOf = (d) => ({ views: step(d, '/suscribir'), started: step(d, '/suscribir/form'), submitted: step(d, '/suscribir/envio'), errors: step(d, '/suscribir/error'), ok: step(d, '/suscribir/ok') });
  const trials = db.prepare("SELECT substr(trial_started, 1, 10) AS day, COUNT(*) AS n FROM organizations WHERE trial_started >= ? GROUP BY 1").all(from);
  const adTrials = db.prepare("SELECT substr(trial_started, 1, 10) AS day, COUNT(*) AS n FROM organizations WHERE trial_started >= ? AND signup_source IS NOT NULL AND signup_source NOT IN ('prueba') GROUP BY 1").all(from);
  const signups = db.prepare(`SELECT name, trial_plan AS plan, substr(trial_started, 1, 10) AS day, COALESCE(signup_source, 'directo') AS source, signup_campaign AS campaign, trial_status AS status
    FROM organizations WHERE trial_started >= ? ORDER BY trial_started DESC LIMIT 100`).all(from);
  const bySource = {}; for (const r of signups) { const k = r.source; bySource[k] = bySource[k] ?? { key: k, trials: 0, converted: 0 }; bySource[k].trials++; if (r.status === 'convertida') bySource[k].converted++; }
  let leads = [];
  try { leads = db.prepare('SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS n FROM leads WHERE created_at >= ? GROUP BY 1').all(from); } catch { /* sin tabla */ }
  const daysList = Array.from({ length: days }, (_, i) => addDays(from, i));
  const by = (list) => Object.fromEntries(list.map((r) => [r.day, r.n]));
  const t = by(trials), l = by(leads), at = by(adTrials);
  const daily = daysList.map((d) => {
    const rs = rows.filter((r) => r.day === d);
    const sources = {}; for (const r of rs) sources[r.source] = (sources[r.source] ?? 0) + r.v;
    return { day: d, visits: rs.reduce((n, r) => n + r.v, 0), sources, trials: t[d] ?? 0, ad_trials: at[d] ?? 0, leads: l[d] ?? 0, funnel: funnelOf(d) };
  });
  const totalBy = (key) => { const m = {}; for (const r of rows) m[r[key]] = (m[r[key]] ?? 0) + r.v; return Object.entries(m).map(([k, v]) => ({ key: k, visits: v })).sort((a, b) => b.visits - a.visits); };
  const visits = daily.reduce((n, d) => n + d.visits, 0), trialsN = daily.reduce((n, d) => n + d.trials, 0);
  return { from, to: today, days, daily, funnel: funnelOf(null), sources: totalBy('source'), campaigns: totalBy('campaign').filter((c) => c.key !== '-'), signups, signup_sources: Object.values(bySource).sort((a, b) => b.trials - a.trials),
    totals: { visits, trials: trialsN, ad_trials: daily.reduce((n, d) => n + d.ad_trials, 0), leads: daily.reduce((n, d) => n + d.leads, 0), today: daily.at(-1)?.visits ?? 0, conversion: visits ? Math.round((trialsN / visits) * 1000) / 10 : 0 } };
}

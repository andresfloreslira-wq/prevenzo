// Asistente del SGI: conversa, orienta, corrige y propone metas, registros y documentos.
// Usa Claude si el servidor tiene HSEQ_ANTHROPIC_API_KEY; si no, responde un orientador local con reglas.
import { aiEnabled, aiKey, aiModel } from './ai-config.js';
import { NORMS, REGISTERS, REGISTER_KEYS, cleanData, missingRequired } from './sgi-registers.js';
import { DOC_KINDS, TEMPLATES, TEMPLATE_KEYS } from './sgi-templates.js';
import { proposeGoals } from './sgi.js';

// La clave y el modelo salen de Plataforma → Inteligencia artificial o, si no, de las variables de entorno.
export { aiEnabled };
const MAX_PROPOSALS = 6;

// ───────────── Validación de propuestas (vengan de la IA o del orientador) ─────────────
export function sanitizeProposals(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const p of list.slice(0, MAX_PROPOSALS * 2)) {
    if (!p || typeof p !== 'object') continue;
    const why = typeof p.why === 'string' ? p.why.slice(0, 400) : '';
    if (p.type === 'registro' && REGISTER_KEYS.includes(p.register)) {
      const data = cleanData(p.register, p.data ?? {});
      if (missingRequired(p.register, data).length) continue;
      const title = String(REGISTERS[p.register].title(data) ?? '').slice(0, 160);
      out.push({ type: 'registro', register: p.register, data, label: String(p.label || `Agregar a ${REGISTERS[p.register].label}: ${title}`).slice(0, 200), why });
    } else if (p.type === 'ejemplos' && REGISTER_KEYS.includes(p.register) && REGISTERS[p.register].examples.length) {
      out.push({ type: 'ejemplos', register: p.register, label: `Cargar ejemplos en ${REGISTERS[p.register].label}`, why });
    } else if (p.type === 'documento' && TEMPLATE_KEYS.includes(p.template)) {
      const tpl = TEMPLATES.find((x) => x.key === p.template);
      out.push({ type: 'documento', template: tpl.key, label: `Crear ${tpl.code} ${tpl.title}`, why: why || tpl.why });
    } else if (p.type === 'documento' && typeof p.title === 'string' && typeof p.content === 'string' && p.content.trim()) {
      const kind = DOC_KINDS[p.kind] ? p.kind : 'otro';
      const clauses = (Array.isArray(p.clauses) ? p.clauses : []).map(String).filter((c) => /^\d{1,2}(\.\d{1,2}){0,2}$/.test(c)).slice(0, 5);
      out.push({ type: 'documento', title: p.title.slice(0, 160), kind, clauses: clauses.length ? clauses : ['7.5'], content: p.content.slice(0, 20000), label: `Guardar como documento: ${p.title.slice(0, 120)}`, why });
    }
    if (out.length >= MAX_PROPOSALS) break;
  }
  return out;
}

// ───────────── Resumen de la empresa para el asistente ─────────────
function contextFor(facts, status, user) {
  const R = facts.records;
  const brief = (reg, n = 12) => R[reg].slice(0, n).map((r) => ({ n: r.number, titulo: r.title, ...(r.computed ? { calculo: r.computed.label } : {}), ...(r.warnings.length ? { observaciones: r.warnings } : {}) }));
  return {
    empresa: facts.org.name, fecha: facts.today, usuario: { nombre: user.full_name, rol: user.role },
    alcance: facts.settings.scope || '(sin definir)', normas: facts.settings.norms.map((x) => NORMS[x]),
    avance: { general: `${status.overall}%`, por_norma: Object.values(status.byNorm).map((b) => `${b.label}: ${b.pct}%`), siguiente_paso: status.next },
    ruta: status.steps.map((s) => ({ paso: s.title, avance: `${s.done}/${s.total}`, pendientes: s.tasks.filter((x) => !x.done).map((x) => `${x.text} (${x.evidence || 'pendiente'})`) })),
    operacion: facts.ops,
    registros: Object.fromEntries(REGISTER_KEYS.filter((k) => !REGISTERS[k].perm).map((k) => [k, { nombre: REGISTERS[k].label, cantidad: R[k].length, con_observaciones: R[k].filter((r) => r.warnings.length).length, items: brief(k) }])),
    objetivos: R.objetivos.map((r) => ({ objetivo: r.data.objetivo, indicador: r.data.indicador, linea_base: r.data.linea_base, meta: r.data.meta, actual: r.data.valor_actual, avance: r.computed?.label ?? 'sin medición' })),
    participacion_reciente: R.participacion.slice(-8).map((r) => ({ tipo: r.data.tipo, texto: r.data.descripcion, estado: r.data.estado || 'Recibida' })),
    documentos: facts.docs.map((d) => `${d.code} ${d.title} (${d.status}, v${d.version})`),
    programas: (facts.programs ?? []).map((p) => ({ programa: p.label, aplica: p.applies, avance: `${p.pct}%`, pendientes: p.steps.filter((x) => !x.done).map((x) => x.text) })),
    ds44: facts.ds44,
    plantillas_sin_crear: TEMPLATES.filter((tpl) => !facts.docs.some((d) => d.template === tpl.key)).map((tpl) => `${tpl.key}: ${tpl.code} ${tpl.title}`),
  };
}

const FIELD_GUIDE = REGISTER_KEYS.filter((k) => !REGISTERS[k].perm && !REGISTERS[k].program).map((k) => `- ${k} (${REGISTERS[k].label}): ${REGISTERS[k].fields.map((f) => `${f.k}${f.options ? `[${f.options.join('|')}]` : ''}${f.type === 'norms' ? '[lista: "9001","14001","45001"]' : ''}`).join(', ')}`).join('\n');

function systemPrompt(context) {
  return `Eres el asistente de implementación del sistema de gestión integrado (ISO 9001, ISO 14001 e ISO 45001) dentro de Prevenzo, una plataforma chilena de prevención de riesgos. Hablas en español de Chile, claro y cercano, como un consultor experto que acompaña a una pyme hacia la certificación.

Tu trabajo:
1. ORIENTAR: di qué hacer ahora y por qué, en pasos concretos, siguiendo la ruta de implementación y el avance real de la empresa.
2. CORREGIR: revisa lo que la empresa registró (observaciones, objetivos poco medibles, riesgos sin acción, causas mal analizadas, requisitos sin evaluar) y explica cómo mejorarlo. Sé honesto si algo no sirve para una auditoría.
3. PROPONER METAS: propone objetivos SMART usando los datos reales de la operación (índices de accidentabilidad, hallazgos, charlas, inspecciones), con línea base, meta, indicador, responsable sugerido y plazo.
4. INVOLUCRAR A LA OPERACIÓN: sugiere cómo hacer participar a supervisores y trabajadores (canal de participación por enlace o QR, charlas, comité paritario, consulta en IPER) y usa lo que ellos ya enviaron.
5. CUMPLIMIENTO LEGAL CHILENO: guía el DS 44 (qué aplica según dotación, Comité Paritario, elecciones, actas, registro en la Dirección del Trabajo dentro de 15 días hábiles), la Ley Karin y los protocolos MINSAL con lo que muestra el contexto (ds44, programas). Explica paso a paso cómo regularizar lo pendiente ante una fiscalización de la DT o la SEREMI. No puedes hacer trámites en el sitio de la DT: indica qué preparar y qué pantalla de Prevenzo usar.
6. ORDENAR LOS DOCUMENTOS: indica qué documentos faltan, en qué carpeta van (capítulo de la norma) y propone crearlos.

Reglas:
- Respuestas breves (máximo unas 250 palabras), con viñetas cuando ayuden. No inventes datos de la empresa: usa el contexto. Si falta información, pregunta una cosa a la vez.
- Cita la cláusula cuando corresponda (ej.: "ISO 45001 5.4").
- Normativa chilena: Ley 16.744, DS 44 (reemplazó a los DS 40 y 54), DS 594, Ley 20.123, Ley 21.643 (Ley Karin), Ley 20.920 (REP), DS 148. Recomienda verificar el texto vigente en bcn.cl. No des asesoría legal definitiva.
- No digas que la empresa está lista para certificar si el avance es menor a 85% o no hay auditoría interna y revisión por la dirección.
- Cuando propongas algo que se pueda agregar al sistema, al FINAL de tu respuesta agrega un bloque <propuestas>JSON</propuestas> con una lista (máximo ${MAX_PROPOSALS}) de:
  {"type":"registro","register":"<clave>","data":{...campos...},"why":"motivo corto"}
  {"type":"documento","template":"<clave de plantilla>","why":"..."}  o  {"type":"documento","title":"...","kind":"procedimiento|instructivo|plan|formato|politica|manual|otro","clauses":["8.1"],"content":"texto con # títulos y - viñetas","why":"..."}
  {"type":"ejemplos","register":"<clave>","why":"..."}
  El usuario las acepta con un botón. Las fechas en formato AAAA-MM-DD y los números como texto ("90").

Campos de cada registro:
${FIELD_GUIDE}

Plantillas de documentos: ${TEMPLATES.map((x) => `${x.key} (${x.code} ${x.title})`).join('; ')}.

Situación actual de la empresa (JSON):
${JSON.stringify(context)}`;
}

export async function askClaude(system, messages, maxTokens = 1800) {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': aiKey(), 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({ model: aiModel(), max_tokens: maxTokens, system, messages }),
    signal: AbortSignal.timeout(90000),
  }).catch(() => null);
  if (!res?.ok) return null;
  const data = await res.json().catch(() => null);
  return data?.content?.map((c) => c.text ?? '').join('').trim() || null;
}

function splitProposals(text) {
  const m = /<propuestas>([\s\S]*?)<\/propuestas>/i.exec(text);
  let list = [];
  if (m) {
    try { list = JSON.parse(m[1].trim()); } catch { list = []; }
  }
  return { text: text.replace(/<propuestas>[\s\S]*?(<\/propuestas>|$)/i, '').trim(), proposals: sanitizeProposals(list) };
}

export async function converse({ facts, status, user, history, message }) {
  if (aiEnabled()) {
    const msgs = [...history.slice(-16).map((h) => ({ role: h.role, content: h.content })), { role: 'user', content: message }];
    // La API exige que la conversación empiece con el usuario.
    while (msgs.length && msgs[0].role !== 'user') msgs.shift();
    const answer = await askClaude(systemPrompt(contextFor(facts, status, user)), msgs);
    if (answer) return { ...splitProposals(answer), engine: 'ia' };
  }
  return { ...localAssistant(message, facts, status), engine: 'guia' };
}

// ───────────── Orientador local (sin IA) ─────────────
const has = (s, re) => re.test(s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase());

export function localAssistant(message, facts, status) {
  const R = facts.records;
  const pending = (step) => step.tasks.filter((x) => !x.done);
  const proposals = [];
  const lines = [];
  const msg = String(message ?? '');

  if (facts.ds44 && has(msg, /ds ?44|comit|paritari|delegad|direcci[oó]n del trabajo|\bdt\b|fiscaliz|inspecci[oó]n del trabajo|elecci[oó]n|votaci/)) {
    const d = facts.ds44;
    lines.push(`Tu cumplimiento del DS 44 va en **${d.cumplimiento}%**.${d.filtro_respondido ? '' : ' Primero responde el filtro en **DS 44 y Comité Paritario → Qué me aplica** para saber exactamente qué te exige.'}`);
    if (d.obras.length) lines.push('', '**Por obra:**', ...d.obras.map((o) => `- ${o}`));
    if (d.pendientes.length) lines.push('', '**Para regularizar ante la Dirección del Trabajo, en este orden:**', ...d.pendientes.slice(0, 8).map((p) => `- ${p.obligacion} (${p.art})${p.evidencia ? ` — hoy: ${p.evidencia}` : ''}`));
    lines.push('', 'Para el comité: crea la elección (convocatoria con 15 días), carga el padrón, entrega las credenciales con QR, vota en línea o en mesa, cierra y conforma el comité. Luego registra el acta en dt.gob.cl dentro de 15 días hábiles con los datos que Prevenzo deja listos para copiar, y anota el folio.');
  } else if (has(msg, /meta|objetivo|kpi|indicador/)) {
    const goals = proposeGoals(facts);
    lines.push('Con los datos de tu operación te propongo estas metas. Revisa la línea base y ajusta el responsable antes de aceptarlas:');
    for (const g of goals.slice(0, MAX_PROPOSALS)) {
      lines.push(`- **${g.objetivo}** Meta: ${g.meta || '(definir)'} ${g.unidad}. ${g._why}`);
      const { _why, ...data } = g;
      proposals.push({ type: 'registro', register: 'objetivos', data, why: _why });
    }
    if (!goals.length) lines.push('- Ya tienes objetivos para los indicadores principales. Actualiza su valor actual cada mes.');
    lines.push('', 'Recuerda: cada objetivo necesita indicador, línea base, meta, responsable y plazo (ISO 6.2). Comunica los objetivos en las charlas y pide a la operación sus ideas de metas.');
  } else if (has(msg, /revis|corrig|error|observac|mal|mejorar lo|que falta/)) {
    const issues = REGISTER_KEYS.filter((k) => !REGISTERS[k].perm).flatMap((k) => R[k].filter((r) => r.warnings.length).map((r) => ({ k, r })));
    if (!issues.length) lines.push(REGISTER_KEYS.some((k) => R[k].length) ? 'Revisé tus registros y no encontré observaciones. ¡Bien! Lo siguiente es mantenerlos al día y evidenciar su uso.' : 'Aún no tienes registros que revisar. Parte por el contexto (FODA) y las partes interesadas.');
    else {
      lines.push(`Revisé tus registros y encontré **${issues.length}** con observaciones. Las más importantes:`);
      for (const { k, r } of issues.slice(0, 8)) lines.push(`- ${REGISTERS[k].label} #${r.number} "${r.title.slice(0, 60)}": ${r.warnings[0]}`);
      lines.push('', 'Ábrelos desde la pestaña Registros: cada uno muestra qué corregir. Un auditor revisaría justamente estos puntos.');
    }
  } else if (has(msg, /particip|operacion|trabajador|terreno|supervisor|comite|consulta/)) {
    const p = R.participacion;
    const sinResp = p.filter((r) => r.warnings.length).length;
    lines.push('Para que la operación participe de verdad (ISO 45001 5.4):');
    lines.push('- Comparte el **enlace de participación** (pestaña Participación) en el grupo de WhatsApp de cada obra y en las charlas: pueden enviar sin cuenta y de forma anónima.');
    lines.push('- Pide en la charla del lunes un peligro y una idea de mejora por cuadrilla.');
    lines.push('- Consulta a los trabajadores al actualizar la matriz IPER y al investigar incidentes, y deja registro.');
    lines.push('- Responde cada aporte en menos de 15 días y cuenta en la charla qué se hizo: eso motiva a seguir participando.');
    lines.push(`- Hoy tienes ${p.length} participación(es)${sinResp ? `, ${sinResp} con respuesta pendiente` : ''}.`);
    proposals.push({ type: 'registro', register: 'comunicaciones', data: { que: 'Canal de participación de trabajadores (enlace y QR) y respuestas a sus aportes', a_quien: 'Todos los trabajadores y contratistas', cuando: 'Cada lunes en la charla y al ingresar', como: 'Charla, grupo de WhatsApp de la obra y afiche con QR', quien: 'Supervisor de cada obra', tipo: 'Interna' }, why: 'Deja planificada la difusión del canal (7.4 y 5.4).' });
    if (!facts.docs.some((d) => d.template === 'participacion')) proposals.push({ type: 'documento', template: 'participacion' });
    if (!R.objetivos.some((r) => /particip/i.test(r.data.indicador ?? ''))) {
      const g = proposeGoals(facts).find((x) => /particip/i.test(x.indicador));
      if (g) { const { _why, ...data } = g; proposals.push({ type: 'registro', register: 'objetivos', data, why: _why }); }
    }
  } else if (has(msg, /certific|auditor externo|organismo|certificadora|estamos listos|listo para/)) {
    const ready = status.overall >= 85;
    lines.push(`Tu avance general es **${status.overall}%** (${Object.values(status.byNorm).map((b) => `${b.label.split(' · ')[0]} ${b.pct}%`).join(', ')}).`);
    lines.push(ready ? 'Estás cerca: puedes cotizar con certificadoras acreditadas.' : 'Todavía no conviene postular: la certificadora pediría evidencia que aún falta.');
    lines.push('', 'El camino es:', '- Operar el sistema al menos 3 meses con registros.', '- Completar una auditoría interna de todas las cláusulas y una revisión por la dirección.', '- Etapa 1: la certificadora revisa documentos y preparación.', '- Etapa 2: auditoría en terreno, entrevistas y registros.', '- Cerrar no conformidades y recibir el certificado (3 años, con seguimientos anuales).');
    const missing = status.steps.filter((s) => s.id !== 'certificacion' && s.pct < 100).slice(0, 4);
    if (missing.length) lines.push('', 'Lo que más te falta:', ...missing.map((s) => `- ${s.title}: ${pending(s).slice(0, 2).map((x) => x.text).join('; ')}`));
  } else if (has(msg, /document|orden|guard|carpeta|drive|sharepoint|archivo|procedimiento|politica/)) {
    const missingTpl = TEMPLATES.filter((tpl) => !facts.docs.some((d) => d.template === tpl.key));
    const drafts = facts.docs.filter((d) => d.status !== 'aprobado' && d.status !== 'obsoleto');
    lines.push(`Tienes **${facts.docs.length}** documento(s): ${facts.docs.filter((d) => d.status === 'aprobado').length} aprobados y ${drafts.length} en borrador o revisión.`);
    lines.push('Prevenzo los ordena solo: cada documento recibe un código (POL, PRO, PLA, FOR…) y queda en la carpeta del capítulo de la norma (01 Contexto … 07 Mejora). Al subir un archivo lo clasifico por su nombre y contenido.');
    lines.push('Para tenerlos también en Google Drive o SharePoint: descarga "Carpetas del SGI", arrastra la carpeta a tu unidad y pega el enlace de cada archivo en su ficha.');
    if (missingTpl.length) {
      lines.push('', 'Te faltan estos documentos base:');
      for (const tpl of missingTpl.slice(0, 5)) lines.push(`- ${tpl.code} ${tpl.title}`);
      for (const tpl of missingTpl.slice(0, 4)) proposals.push({ type: 'documento', template: tpl.key });
    }
    if (drafts.length) lines.push('', `Pendiente de aprobar: ${drafts.slice(0, 4).map((d) => d.code).join(', ')}.`);
  } else if (has(msg, /legal|ley|decreto|norma chilena|ds ?44|ds ?594/)) {
    lines.push(`Tienes ${R.legal.length} requisito(s) legal(es) registrados; ${R.legal.filter((r) => r.warnings.length).length} con observaciones.`);
    lines.push('- Identifica las leyes que aplican (seguridad, ambiente y las de tu servicio) y los requisitos de tus mandantes.', '- Evalúa el cumplimiento de cada una al menos una vez al año y guarda la evidencia.', '- Revisa siempre el texto vigente en bcn.cl/leychile.');
    if (R.legal.length < 5) proposals.push({ type: 'ejemplos', register: 'legal', why: 'Carga los requisitos más comunes en Chile y ajústalos.' });
  } else {
    const next = status.steps.find((s) => s.id === status.next?.step);
    lines.push(`Vas en **${status.overall}%** de la implementación. ${Object.values(status.byNorm).map((b) => `${b.label.split(' · ')[0]}: ${b.pct}%`).join(' · ')}.`);
    if (next) {
      lines.push('', `**Siguiente paso: ${next.title}.** ${next.que}`, '', 'Qué hacer ahora:');
      for (const task of pending(next).slice(0, 4)) lines.push(`- ${task.text}${task.evidence ? ` (${task.evidence})` : ''}`);
      lines.push('', `Cómo hacerlo en Prevenzo: ${next.como}`);
      const regLinks = pending(next).map((x) => x.link).filter((l) => l?.startsWith('reg:')).map((l) => l.slice(4));
      for (const reg of [...new Set(regLinks)].slice(0, 2)) if (R[reg].length === 0 && REGISTERS[reg].examples.length) proposals.push({ type: 'ejemplos', register: reg, why: 'Parte con ejemplos y adáptalos.' });
      const docLinks = pending(next).map((x) => x.link).filter((l) => l?.startsWith('doc:')).map((l) => l.slice(4));
      for (const tpl of docLinks.slice(0, 2)) if (!facts.docs.some((d) => d.template === tpl)) proposals.push({ type: 'documento', template: tpl });
    }
    lines.push('', 'Puedes preguntarme: "propón metas", "revisa mis registros", "¿cómo hago participar a la operación?", "ordena mis documentos" o "¿qué falta para certificar?".');
  }
  if (!aiEnabled()) lines.push('', '_Orientación automática de Prevenzo. Con la IA activada en el servidor la conversación es libre._');
  return { text: lines.join('\n'), proposals: sanitizeProposals(proposals) };
}

// ───────────── Clasificación de documentos con IA (opcional) ─────────────
export async function aiClassify(filename, snippet) {
  if (!aiEnabled()) return null;
  const text = await askClaude('Clasificas documentos de sistemas de gestión ISO 9001/14001/45001. Responde solo JSON.', [{
    role: 'user',
    content: `Archivo: ${filename}\nInicio del contenido:\n${String(snippet).slice(0, 2500)}\n\nResponde {"title":"título limpio","kind":"politica|manual|procedimiento|instructivo|plan|formato|otro","clauses":["8.1"]} usando la numeración común (4 a 10) de la estructura de alto nivel.`,
  }], 300);
  if (!text) return null;
  try {
    const j = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
    const clauses = (Array.isArray(j.clauses) ? j.clauses : []).map(String).filter((c) => /^\d{1,2}(\.\d{1,2}){0,2}$/.test(c) && Number(c.split('.')[0]) >= 4 && Number(c.split('.')[0]) <= 10);
    return { title: typeof j.title === 'string' ? j.title.slice(0, 160) : null, kind: DOC_KINDS[j.kind] ? j.kind : null, clauses };
  } catch {
    return null;
  }
}

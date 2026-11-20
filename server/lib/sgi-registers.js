// Registros del sistema de gestión integrado (estructura de alto nivel común a ISO 9001, 14001 y 45001).
// Cada registro trae su explicación, sus campos, sus cálculos, sus revisiones automáticas ("el corrector")
// y ejemplos editables para partir rápido.

import { PROGRAM_LABELS } from './programs.js';

// Fecha de vencimiento de un examen a partir de su fecha y vigencia ("6 meses", "1 año", …).
const examVence = (fecha, vig) => { const n = parseInt(vig, 10) || 1; const m = /año/.test(vig) ? n * 12 : n; const d = new Date(`${fecha}T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() + m); return d.toISOString().slice(0, 10); };

export const NORMS = {
  9001: 'ISO 9001 · Calidad',
  14001: 'ISO 14001 · Medio ambiente',
  45001: 'ISO 45001 · Seguridad y salud en el trabajo',
};
export const NORM_KEYS = Object.keys(NORMS);

// Carpetas del repositorio documental: una por capítulo de la estructura de alto nivel.
export const CHAPTERS = {
  4: '01 Contexto de la organización',
  5: '02 Liderazgo y participación',
  6: '03 Planificación',
  7: '04 Apoyo',
  8: '05 Operación',
  9: '06 Evaluación del desempeño',
  10: '07 Mejora',
};
export const chapterOf = (clause) => CHAPTERS[Number(String(clause ?? '').split('.')[0])] ?? CHAPTERS[7];

// ───────────── Tipos de campo ─────────────
const t = (k, label, extra = {}) => ({ k, label, type: 'text', ...extra });
const ta = (k, label, extra = {}) => ({ k, label, type: 'textarea', ...extra });
const sel = (k, label, options, extra = {}) => ({ k, label, type: 'select', options, ...extra });
const num = (k, label, extra = {}) => ({ k, label, type: 'number', ...extra });
const date = (k, label, extra = {}) => ({ k, label, type: 'date', ...extra });
const user = (k, label, extra = {}) => ({ k, label, type: 'user', ...extra });
const norms = (k = 'normas', label = 'Normas que aplica') => ({ k, label, type: 'norms' });
const scale5 = (k, label, help) => sel(k, label, ['1', '2', '3', '4', '5'], { help });
const file = (k, label, extra = {}) => ({ k, label, type: 'file', ...extra });

const PROGRAM_LABELS_PLACEHOLDER = PROGRAM_LABELS;
const blank = (v) => v === undefined || v === null || String(v).trim() === '';
const n = (v) => (blank(v) ? null : Number(v));
const daysSince = (iso, today) => (iso ? Math.round((Date.parse(today) - Date.parse(iso.slice(0, 10))) / 86400000) : null);

// ───────────── Cálculos ─────────────
// product: multiplica dos campos y clasifica el resultado por tramos.
// progress: avance de un indicador hacia su meta, desde la línea base.
// threshold: clasifica un valor por tramos.
export function computeValue(spec, data) {
  if (!spec) return null;
  if (spec.type === 'product') {
    const a = n(data[spec.of[0]]);
    const b = n(data[spec.of[1]]);
    if (a === null || b === null) return null;
    const value = a * b;
    const band = spec.bands.find(([max]) => value <= max) ?? spec.bands.at(-1);
    return { value, label: band[1], tone: band[2] };
  }
  if (spec.type === 'threshold') {
    const value = n(data[spec.of]);
    if (value === null) return null;
    const band = spec.bands.find(([min]) => value >= min) ?? spec.bands.at(-1);
    return { value, label: band[1], tone: band[2] };
  }
  if (spec.type === 'ratio') {
    const a = n(data[spec.of[0]]);
    const b = n(data[spec.of[1]]);
    if (a === null || !b) return null;
    const value = Math.round((a / b) * 100) / 100;
    const band = spec.bands.find(([max]) => value <= max) ?? spec.bands.at(-1);
    return { value, label: band[1], tone: band[2] };
  }
  if (spec.type === 'progress') {
    const base = n(data.linea_base);
    const goal = n(data.meta);
    const now = n(data.valor_actual);
    if (goal === null || now === null) return null;
    const down = data.sentido === 'Disminuir';
    let pct;
    if (data.sentido === 'Mantener') pct = (down ? now <= goal : now >= goal) ? 100 : Math.round((100 * now) / (goal || 1));
    else if (base !== null && base !== goal) pct = Math.round((100 * (now - base)) / (goal - base));
    else pct = down ? (now <= goal ? 100 : Math.round((100 * goal) / (now || 1))) : Math.round((100 * now) / (goal || 1));
    pct = Math.max(0, Math.min(100, pct));
    return { value: pct, label: `${pct}%`, tone: pct >= 100 ? 'ok' : pct >= 60 ? 'info' : 'warn', unit: '%' };
  }
  return null;
}

// ───────────── Definiciones ─────────────
export const REGISTERS = {
  contexto: {
    label: 'Contexto (FODA)', clause: '4.1', norms: NORM_KEYS, title: (d) => d.descripcion,
    que: 'Las cuestiones internas (fortalezas y debilidades) y externas (oportunidades y amenazas) que pueden ayudar o dificultar que el sistema logre sus resultados.',
    para: 'Es la base para identificar riesgos y oportunidades (cláusula 6.1). El auditor preguntará cómo determinaron el contexto y cada cuánto lo revisan.',
    tip: 'Sé concreto: "rotación de 30% anual en subcontratistas" sirve; "falta personal" no. Cada debilidad o amenaza importante debería terminar como un riesgo en el registro de riesgos y oportunidades.',
    fields: [
      sel('tipo', 'Tipo', ['Fortaleza', 'Oportunidad', 'Debilidad', 'Amenaza'], { required: true }),
      sel('tema', 'Tema', ['Personas', 'Procesos', 'Clientes y mercado', 'Legal y normativo', 'Ambiental', 'Tecnología', 'Seguridad y salud', 'Finanzas']),
      ta('descripcion', 'Descripción', { required: true }),
      ta('efecto', 'Cómo afecta al sistema de gestión'),
      norms(),
    ],
    columns: ['tipo', 'tema', 'descripcion'],
    checks: (d) => [
      String(d.descripcion ?? '').length < 25 && 'La descripción es muy general: agrega un dato concreto (cifra, lugar o ejemplo).',
      ['Debilidad', 'Amenaza'].includes(d.tipo) && blank(d.efecto) && 'Indica cómo afecta: así podrás convertirlo en un riesgo con su acción.',
    ],
    examples: [
      { tipo: 'Fortaleza', tema: 'Personas', descripcion: 'Equipo de prevención con experiencia en faenas mineras e industriales y supervisores con curso de liderazgo en seguridad.', efecto: 'Facilita implementar controles operacionales y capacitar en terreno.', normas: ['45001'] },
      { tipo: 'Oportunidad', tema: 'Clientes y mercado', descripcion: 'Los mandantes mineros piden proveedores con sistema de gestión certificado en sus licitaciones del próximo año.', efecto: 'Certificar abre contratos nuevos y mejora la evaluación de proveedor.', normas: ['9001', '45001'] },
      { tipo: 'Debilidad', tema: 'Procesos', descripcion: 'Registros de charlas e inspecciones en papel que se pierden entre la obra y la oficina (aprox. 15% sin respaldo).', efecto: 'Falta de evidencia ante auditorías y mandantes.', normas: ['9001', '45001'] },
      { tipo: 'Amenaza', tema: 'Personas', descripcion: 'Rotación cercana al 30% anual en trabajadores subcontratados.', efecto: 'Personal sin inducción ni conocimiento de los riesgos de la obra.', normas: ['45001'] },
      { tipo: 'Amenaza', tema: 'Legal y normativo', descripcion: 'El DS 44 exige actualizar la matriz de riesgos y el programa preventivo con participación de los trabajadores.', efecto: 'Riesgo de multas si no se actualiza la gestión preventiva.', normas: ['45001'] },
      { tipo: 'Oportunidad', tema: 'Ambiental', descripcion: 'La Ley REP (20.920) permite valorizar envases y embalajes con gestores autorizados.', efecto: 'Reducir costos de disposición y mejorar desempeño ambiental.', normas: ['14001'] },
    ],
  },

  partes: {
    label: 'Partes interesadas', clause: '4.2', norms: NORM_KEYS, title: (d) => d.parte,
    que: 'Las personas u organizaciones que pueden afectar o verse afectadas por la empresa, con sus necesidades y expectativas.',
    para: 'Permite saber qué requisitos debe cumplir el sistema además de la ley (por ejemplo, exigencias del mandante). El auditor revisará que exista y que se haga seguimiento.',
    tip: 'Marca "Sí" cuando la necesidad se vuelve obligatoria (por contrato o por ley): esos casos deben aparecer también en requisitos legales y otros requisitos.',
    fields: [
      sel('parte', 'Parte interesada', ['Trabajadores', 'Comité paritario', 'Clientes o mandantes', 'Organismo administrador (mutual)', 'Autoridad (SEREMI, Dirección del Trabajo, SMA)', 'Proveedores y contratistas', 'Comunidad y vecinos', 'Dueños o accionistas', 'Otra'], { required: true }),
      ta('necesidades', 'Necesidades y expectativas', { required: true }),
      sel('obligatorio', '¿Es obligatorio cumplirlo?', ['Sí', 'No']),
      ta('como', 'Cómo le damos respuesta'),
      t('seguimiento', 'Seguimiento (frecuencia o evidencia)'),
      norms(),
    ],
    columns: ['parte', 'necesidades', 'obligatorio'],
    checks: (d) => [
      blank(d.como) && 'Falta indicar cómo le das respuesta a esta parte interesada.',
      blank(d.seguimiento) && 'Define cómo harás seguimiento (reunión, encuesta, informe).',
    ],
    examples: [
      { parte: 'Trabajadores', necesidades: 'Trabajar sin accidentes, contar con EPP adecuado, ser escuchados en las decisiones de seguridad.', obligatorio: 'Sí', como: 'Charlas diarias, entrega de EPP con registro, canal de participación por QR.', seguimiento: 'Mensual, en reunión del comité paritario.', normas: ['45001'] },
      { parte: 'Clientes o mandantes', necesidades: 'Cumplir plazos y calidad del servicio, cumplir su reglamento especial de empresas contratistas y entregar indicadores mensuales.', obligatorio: 'Sí', como: 'Informe mensual de accidentabilidad y avance; acceso del mandante a Prevenzo.', seguimiento: 'Reunión mensual de coordinación.', normas: ['9001', '45001'] },
      { parte: 'Organismo administrador (mutual)', necesidades: 'Denuncia oportuna de accidentes (DIAT) y ejecución del programa de trabajo preventivo.', obligatorio: 'Sí', como: 'Registro de accidentes con DIAT y seguimiento de recomendaciones.', seguimiento: 'Trimestral.', normas: ['45001'] },
      { parte: 'Autoridad (SEREMI, Dirección del Trabajo, SMA)', necesidades: 'Cumplimiento legal, notificación inmediata de accidentes graves y fatales.', obligatorio: 'Sí', como: 'Matriz legal evaluada y protocolo de accidente grave.', seguimiento: 'Evaluación de cumplimiento legal semestral.', normas: ['14001', '45001'] },
      { parte: 'Comunidad y vecinos', necesidades: 'Bajo ruido y polvo, horarios respetados, buen manejo de residuos.', obligatorio: 'No', como: 'Humectación de caminos, horario de trabajo publicado, retiro de residuos semanal.', seguimiento: 'Registro de reclamos de la comunidad.', normas: ['14001'] },
      { parte: 'Proveedores y contratistas', necesidades: 'Pago oportuno y reglas claras de seguridad para ingresar a obra.', obligatorio: 'No', como: 'Inducción a contratistas y evaluación de proveedores.', seguimiento: 'Evaluación semestral.', normas: ['9001', '45001'] },
    ],
  },

  riesgos: {
    label: 'Riesgos y oportunidades', clause: '6.1', norms: NORM_KEYS, title: (d) => d.descripcion,
    que: 'Lo que puede salir mal (riesgos) o mejor (oportunidades) para que el sistema logre sus resultados, con las acciones para abordarlos.',
    para: 'Es el corazón del "pensamiento basado en riesgos". Los peligros de seguridad van en la matriz IPER y los aspectos ambientales en su propio registro; aquí van los riesgos del negocio y del sistema.',
    tip: 'Nivel = probabilidad × impacto (1 a 5 cada uno). Desde 10 (medio) define una acción con responsable y plazo. Revisa su eficacia en la revisión por la dirección.',
    fields: [
      sel('tipo', 'Tipo', ['Riesgo', 'Oportunidad'], { required: true }),
      t('proceso', 'Proceso'),
      ta('descripcion', 'Descripción', { required: true }),
      t('origen', 'Origen (cuestión del FODA o parte interesada)'),
      scale5('probabilidad', 'Probabilidad (1 a 5)', '1: casi imposible · 3: posible · 5: casi seguro'),
      scale5('impacto', 'Impacto (1 a 5)', '1: insignificante · 3: moderado · 5: muy grave'),
      ta('accion', 'Acción para abordarlo'),
      user('responsable', 'Responsable'),
      date('plazo', 'Plazo'),
      t('eficacia', 'Eficacia de la acción'),
      norms(),
    ],
    computed: { k: 'nivel', label: 'Nivel', type: 'product', of: ['probabilidad', 'impacto'], bands: [[6, 'Bajo', 'ok'], [14, 'Medio', 'warn'], [25, 'Alto', 'crit']] },
    columns: ['tipo', 'proceso', 'descripcion', 'nivel', 'responsable', 'plazo'],
    checks: (d, { computed }) => [
      computed && computed.value >= 10 && blank(d.accion) && `Nivel ${computed.label.toLowerCase()} sin acción: define cómo lo abordarás.`,
      !blank(d.accion) && (blank(d.responsable) || blank(d.plazo)) && 'La acción necesita responsable y plazo.',
      (blank(d.probabilidad) || blank(d.impacto)) && 'Evalúa probabilidad e impacto para calcular el nivel.',
    ],
    examples: [
      { tipo: 'Riesgo', proceso: 'Gestión de contratos', descripcion: 'Perder la renovación del contrato principal por no contar con sistema de gestión certificado.', origen: 'FODA: exigencia de mandantes', probabilidad: '3', impacto: '5', accion: 'Implementar el SGI y postular a certificación en 12 meses.', eficacia: '', normas: ['9001', '45001'] },
      { tipo: 'Riesgo', proceso: 'Operación en obra', descripcion: 'Trabajadores nuevos ingresan sin inducción por la alta rotación de subcontratistas.', origen: 'FODA: rotación 30%', probabilidad: '4', impacto: '4', accion: 'Inducción obligatoria registrada en Prevenzo antes del primer turno.', normas: ['45001'] },
      { tipo: 'Riesgo', proceso: 'Información documentada', descripcion: 'Pérdida de registros en papel que impide demostrar cumplimiento.', origen: 'FODA: registros en papel', probabilidad: '3', impacto: '3', accion: 'Digitalizar charlas, inspecciones y hallazgos en Prevenzo.', normas: ['9001', '45001'] },
      { tipo: 'Oportunidad', proceso: 'Gestión de residuos', descripcion: 'Valorizar residuos de embalaje con gestor autorizado (Ley REP).', origen: 'FODA: Ley 20.920', probabilidad: '4', impacto: '2', accion: 'Cotizar gestor y habilitar punto de segregación en obra.', normas: ['14001'] },
      { tipo: 'Oportunidad', proceso: 'Comercial', descripcion: 'Usar los indicadores de seguridad como ventaja en licitaciones.', origen: 'Parte interesada: mandantes', probabilidad: '3', impacto: '3', accion: 'Incluir informe de accidentabilidad en las ofertas.', normas: ['9001'] },
    ],
  },

  legal: {
    label: 'Requisitos legales y otros', clause: '6.1', norms: NORM_KEYS, title: (d) => `${d.norma ?? ''} ${d.articulo ?? ''}`.trim(),
    que: 'Las leyes, decretos y otros compromisos (contratos, reglamentos del mandante) que la empresa debe cumplir, con la evidencia de cumplimiento.',
    para: 'ISO 14001 y 45001 exigen identificarlos, tenerlos accesibles y evaluar su cumplimiento periódicamente (cláusula 9.1.2). ISO 9001 pide los requisitos legales del producto o servicio.',
    tip: 'Los ejemplos son un punto de partida: verifica siempre el texto vigente en www.bcn.cl/leychile. Evalúa el cumplimiento al menos una vez al año y genera una acción si algo no se cumple.',
    fields: [
      t('norma', 'Norma (ley, decreto, contrato)', { required: true }),
      t('articulo', 'Artículo o sección'),
      ta('requisito', 'Qué exige', { required: true }),
      t('aplica', 'A qué proceso o área aplica'),
      ta('evidencia', 'Evidencia de cumplimiento'),
      sel('cumplimiento', 'Cumplimiento', ['Cumple', 'Cumple parcialmente', 'No cumple', 'No evaluado']),
      date('evaluado', 'Última evaluación'),
      norms(),
    ],
    columns: ['norma', 'articulo', 'requisito', 'cumplimiento', 'evaluado'],
    checks: (d, { today }) => [
      (blank(d.cumplimiento) || d.cumplimiento === 'No evaluado') && 'Evalúa el cumplimiento (cláusula 9.1.2).',
      ['No cumple', 'Cumple parcialmente'].includes(d.cumplimiento) && 'No se cumple por completo: crea una acción para cerrarlo.',
      !blank(d.evaluado) && daysSince(d.evaluado, today) > 365 && 'La evaluación tiene más de un año: vuelve a evaluarlo.',
      d.cumplimiento === 'Cumple' && blank(d.evidencia) && 'Indica la evidencia que demuestra que se cumple.',
    ],
    examples: [
      { norma: 'Ley 16.744', articulo: 'Arts. 66, 67, 68, 76', requisito: 'Seguro social contra accidentes del trabajo y enfermedades profesionales: afiliación a organismo administrador, comités paritarios, departamento de prevención y denuncia de accidentes.', aplica: 'Toda la empresa', evidencia: 'Certificado de afiliación a la mutual; actas del comité paritario; DIAT de los accidentes.', cumplimiento: 'No evaluado', normas: ['45001'] },
      { norma: 'DS 44 (2024)', articulo: 'Reglamento de gestión preventiva', requisito: 'Gestión preventiva de los riesgos laborales: matriz de identificación de peligros y evaluación de riesgos, programa de trabajo preventivo, información de riesgos a los trabajadores. Reemplazó a los DS 40 y DS 54.', aplica: 'Todas las obras', evidencia: 'Matriz IPER en Prevenzo; programa preventivo; registro de charlas.', cumplimiento: 'No evaluado', normas: ['45001'] },
      { norma: 'DS 594', articulo: 'Condiciones sanitarias y ambientales básicas', requisito: 'Agua potable, servicios higiénicos, comedores, ventilación, ruido, iluminación, EPP y límites de exposición en los lugares de trabajo.', aplica: 'Instalaciones de faena', evidencia: 'Inspecciones de condiciones sanitarias; mediciones de ruido.', cumplimiento: 'No evaluado', normas: ['45001', '14001'] },
      { norma: 'Ley 20.123', articulo: 'Art. 183-E del Código del Trabajo', requisito: 'Régimen de subcontratación: el mandante debe vigilar el cumplimiento de la normativa de seguridad de contratistas y subcontratistas.', aplica: 'Obras con subcontratistas', evidencia: 'Reglamento especial de empresas contratistas; control documental de contratistas.', cumplimiento: 'No evaluado', normas: ['45001'] },
      { norma: 'Ley 21.643 (Ley Karin)', articulo: 'Modifica Código del Trabajo', requisito: 'Protocolo de prevención del acoso laboral, sexual y la violencia en el trabajo; procedimiento de investigación y canal de denuncias.', aplica: 'Toda la empresa', evidencia: 'Protocolo publicado y difundido; registro de difusión.', cumplimiento: 'No evaluado', normas: ['45001'] },
      { norma: 'Ley 20.001 y DS 63', articulo: 'Manejo manual de carga', requisito: 'Límite de carga manual (25 kg hombres) y capacitación en técnicas de manejo de carga.', aplica: 'Bodega y montaje', evidencia: 'Capacitación registrada; ayudas mecánicas.', cumplimiento: 'No evaluado', normas: ['45001'] },
      { norma: 'DS 148', articulo: 'Residuos peligrosos', requisito: 'Almacenamiento, etiquetado, transporte autorizado y declaración de residuos peligrosos (aceites usados, envases contaminados).', aplica: 'Mantención de equipos', evidencia: 'Bodega de RESPEL; declaración en SIDREP.', cumplimiento: 'No evaluado', normas: ['14001'] },
      { norma: 'Ley 20.920 (REP)', articulo: 'Responsabilidad extendida del productor', requisito: 'Gestión de residuos de productos prioritarios (envases, neumáticos, aceites) mediante gestores autorizados.', aplica: 'Compras y residuos', evidencia: 'Certificados de gestor autorizado.', cumplimiento: 'No evaluado', normas: ['14001'] },
      { norma: 'Ley 21.012', articulo: 'Art. 184 bis del Código del Trabajo', requisito: 'Ante riesgo grave e inminente, el empleador debe informar, suspender las faenas y el trabajador puede interrumpir sus labores.', aplica: 'Todas las obras', evidencia: 'Procedimiento de detención de faena; charlas de difusión.', cumplimiento: 'No evaluado', normas: ['45001'] },
    ],
  },

  aspectos: {
    label: 'Aspectos ambientales', clause: '6.1', norms: ['14001'], title: (d) => `${d.actividad ?? ''}: ${d.aspecto ?? ''}`,
    que: 'Los elementos de las actividades que interactúan con el medio ambiente (aspecto) y el cambio que provocan (impacto).',
    para: 'ISO 14001 exige identificarlos considerando el ciclo de vida y condiciones normales, anormales y de emergencia, y determinar cuáles son significativos.',
    tip: 'Significancia = frecuencia × severidad. Desde 12 es significativo: debe tener un control operacional y, si conviene, un objetivo ambiental.',
    fields: [
      t('actividad', 'Actividad', { required: true }),
      t('aspecto', 'Aspecto ambiental', { required: true }),
      t('impacto', 'Impacto ambiental', { required: true }),
      sel('condicion', 'Condición', ['Normal', 'Anormal', 'Emergencia']),
      scale5('frecuencia', 'Frecuencia (1 a 5)', '1: rara vez · 5: permanente'),
      scale5('severidad', 'Severidad (1 a 5)', '1: imperceptible · 5: daño grave o irreversible'),
      ta('control', 'Control operacional'),
      t('requisito', 'Requisito legal asociado'),
    ],
    computed: { k: 'significancia', label: 'Significancia', type: 'product', of: ['frecuencia', 'severidad'], bands: [[5, 'No significativo', 'ok'], [11, 'Moderado', 'warn'], [25, 'Significativo', 'crit']] },
    columns: ['actividad', 'aspecto', 'impacto', 'condicion', 'significancia'],
    checks: (d, { computed }) => [
      computed && computed.value >= 12 && blank(d.control) && 'Aspecto significativo sin control operacional.',
      (blank(d.frecuencia) || blank(d.severidad)) && 'Evalúa frecuencia y severidad.',
    ],
    examples: [
      { actividad: 'Construcción y montaje', aspecto: 'Generación de residuos de construcción (escombros, madera)', impacto: 'Uso de relleno sanitario y contaminación del suelo', condicion: 'Normal', frecuencia: '5', severidad: '3', control: 'Segregación en puntos limpios y retiro con gestor autorizado.', requisito: 'Ordenanza municipal; DS 594' },
      { actividad: 'Operación de maquinaria', aspecto: 'Consumo de combustible y emisión de gases', impacto: 'Contaminación atmosférica y gases de efecto invernadero', condicion: 'Normal', frecuencia: '5', severidad: '2', control: 'Mantención preventiva y control de ralentí.', requisito: '' },
      { actividad: 'Mantención de equipos', aspecto: 'Derrame de aceite o combustible', impacto: 'Contaminación de suelo y agua', condicion: 'Emergencia', frecuencia: '2', severidad: '5', control: 'Kit antiderrame en cada frente y bandejas bajo equipos.', requisito: 'DS 148' },
      { actividad: 'Excavaciones', aspecto: 'Emisión de polvo', impacto: 'Afectación de la calidad del aire para vecinos', condicion: 'Normal', frecuencia: '4', severidad: '3', control: 'Humectación de caminos dos veces al día.', requisito: '' },
      { actividad: 'Mantención de equipos', aspecto: 'Generación de aceites usados', impacto: 'Contaminación de suelo si se maneja mal', condicion: 'Normal', frecuencia: '3', severidad: '4', control: 'Bodega de residuos peligrosos y retiro autorizado.', requisito: 'DS 148' },
    ],
  },

  objetivos: {
    label: 'Objetivos y metas', clause: '6.2', norms: NORM_KEYS, title: (d) => d.objetivo,
    que: 'Lo que la empresa se compromete a lograr, con un indicador medible, una meta, un responsable, un plazo y los recursos necesarios.',
    para: 'Las tres normas exigen objetivos coherentes con la política, medibles y con seguimiento. El auditor pedirá ver cómo van y qué hacen si no se cumplen.',
    tip: 'Usa la regla SMART: específico, medible, alcanzable, relevante y con plazo. Registra el valor actual cada mes para ver el avance. Pide al asistente que te proponga metas a partir de tus datos.',
    fields: [
      ta('objetivo', 'Objetivo', { required: true }),
      norms(),
      t('indicador', 'Indicador'),
      t('formula', 'Fórmula o forma de medir'),
      sel('sentido', 'Sentido', ['Aumentar', 'Disminuir', 'Mantener']),
      num('linea_base', 'Línea base'),
      num('meta', 'Meta'),
      t('unidad', 'Unidad'),
      num('valor_actual', 'Valor actual'),
      sel('frecuencia', 'Frecuencia de medición', ['Mensual', 'Trimestral', 'Semestral', 'Anual']),
      user('responsable', 'Responsable'),
      date('plazo', 'Plazo'),
      t('recursos', 'Recursos'),
      ta('acciones', 'Plan de acción'),
    ],
    computed: { k: 'avance', label: 'Avance', type: 'progress' },
    columns: ['objetivo', 'indicador', 'meta', 'valor_actual', 'avance', 'plazo'],
    checks: (d) => [
      blank(d.indicador) && 'Falta el indicador: sin él el objetivo no es medible.',
      blank(d.meta) && 'Define la meta (un número).',
      blank(d.linea_base) && 'Registra la línea base: sin ella no podrás demostrar mejora.',
      blank(d.responsable) && 'Asigna un responsable.',
      blank(d.plazo) && 'Define un plazo.',
      blank(d.acciones) && 'Agrega el plan de acción (qué se hará para lograrlo).',
      (!Array.isArray(d.normas) || !d.normas.length) && 'Indica a qué norma aporta.',
    ],
    examples: [
      { objetivo: 'Reducir los accidentes con tiempo perdido.', normas: ['45001'], indicador: 'Índice de frecuencia', formula: 'Accidentes con tiempo perdido × 1.000.000 / horas hombre', sentido: 'Disminuir', linea_base: '', meta: '', unidad: 'IF', valor_actual: '', frecuencia: 'Mensual', recursos: 'Horas de supervisión y capacitación', acciones: 'Reforzar AST diaria, inspecciones planeadas y cierre de hallazgos críticos en 24 h.' },
      { objetivo: 'Cerrar a tiempo los hallazgos de seguridad.', normas: ['45001', '9001'], indicador: '% de hallazgos cerrados dentro del plazo', formula: 'Cerrados en plazo / cerrados × 100', sentido: 'Aumentar', linea_base: '', meta: '90', unidad: '%', valor_actual: '', frecuencia: 'Mensual', recursos: 'Prevenzo; supervisores', acciones: 'Avisos automáticos de vencimiento y revisión semanal en reunión de obra.' },
      { objetivo: 'Valorizar los residuos no peligrosos.', normas: ['14001'], indicador: '% de residuos valorizados', formula: 'kg valorizados / kg generados × 100', sentido: 'Aumentar', linea_base: '10', meta: '30', unidad: '%', valor_actual: '', frecuencia: 'Trimestral', recursos: 'Contenedores y gestor autorizado', acciones: 'Punto limpio por obra y charla mensual de segregación.' },
      { objetivo: 'Aumentar la satisfacción de los clientes.', normas: ['9001'], indicador: 'Nota promedio de la encuesta de satisfacción', formula: 'Promedio de encuestas del período', sentido: 'Aumentar', linea_base: '80', meta: '90', unidad: 'puntos', valor_actual: '', frecuencia: 'Semestral', recursos: 'Encuesta digital', acciones: 'Encuesta al cierre de cada servicio y análisis de reclamos.' },
      { objetivo: 'Involucrar a los trabajadores en la seguridad.', normas: ['45001'], indicador: 'Sugerencias de trabajadores respondidas en 15 días', formula: 'Respondidas en plazo / recibidas × 100', sentido: 'Aumentar', linea_base: '0', meta: '100', unidad: '%', valor_actual: '', frecuencia: 'Mensual', recursos: 'Canal de participación por QR', acciones: 'Difundir el enlace en las charlas y responder en la reunión semanal.' },
    ],
  },

  competencias: {
    label: 'Competencias y formación', clause: '7.2', norms: NORM_KEYS, title: (d) => d.cargo,
    que: 'La educación, formación y experiencia que necesita cada cargo que afecta al desempeño del sistema, y las brechas de cada persona.',
    para: 'El auditor pedirá evidencia de que el personal es competente (certificados, capacitaciones, inducciones). Las charlas registradas en Prevenzo sirven como evidencia de toma de conciencia (7.3).',
    tip: 'Parte por los cargos críticos (supervisores, operadores de equipos, rigger, prevencionista). Si hay brecha, define la capacitación y su plazo.',
    fields: [
      t('cargo', 'Cargo', { required: true }),
      ta('requisitos', 'Requisitos (educación, experiencia, licencias)'),
      ta('formacion', 'Formación requerida'),
      t('evidencia', 'Evidencia'),
      sel('brecha', 'Brecha', ['Sin brecha', 'Con brecha']),
      t('accion', 'Acción para cerrar la brecha'),
    ],
    columns: ['cargo', 'formacion', 'brecha'],
    checks: (d) => [d.brecha === 'Con brecha' && blank(d.accion) && 'Hay brecha: define la capacitación para cerrarla.'],
    examples: [
      { cargo: 'Supervisor de terreno', requisitos: 'Técnico o 3 años de experiencia en supervisión.', formacion: 'Liderazgo en seguridad, investigación de incidentes, primeros auxilios.', evidencia: 'Certificados en carpeta personal', brecha: 'Sin brecha' },
      { cargo: 'Operador de grúa horquilla', requisitos: 'Licencia clase D vigente.', formacion: 'Curso de operación segura y examen psicosensotécnico.', evidencia: 'Licencia y certificado', brecha: 'Con brecha', accion: 'Renovar psicosensotécnico antes de fin de mes.' },
      { cargo: 'Trabajador de altura', requisitos: 'Examen de altura física vigente.', formacion: 'Curso de trabajo en altura y uso de arnés.', evidencia: 'Registro de charla y examen', brecha: 'Sin brecha' },
    ],
  },

  comunicaciones: {
    label: 'Comunicaciones', clause: '7.4', norms: NORM_KEYS, title: (d) => d.que,
    que: 'Qué se comunica, cuándo, a quién, cómo y quién lo hace, tanto interna como externamente.',
    para: 'Las tres normas lo exigen; ISO 45001 agrega comunicar a contratistas y visitas, e ISO 14001 lo relacionado con aspectos ambientales y requisitos legales.',
    tip: 'Una fila por comunicación recurrente basta. Incluye la difusión de la política, los objetivos y los resultados de las auditorías.',
    fields: [t('que', '¿Qué se comunica?', { required: true }), t('a_quien', '¿A quién?'), t('cuando', '¿Cuándo?'), t('como', '¿Cómo?'), t('quien', '¿Quién lo comunica?'), sel('tipo', 'Tipo', ['Interna', 'Externa'])],
    columns: ['que', 'a_quien', 'cuando', 'como'],
    checks: (d) => [(blank(d.cuando) || blank(d.como)) && 'Completa cuándo y cómo se comunica.'],
    examples: [
      { que: 'Política integrada y objetivos', a_quien: 'Todos los trabajadores', cuando: 'Al ingresar y cada vez que cambie', como: 'Inducción, diario mural y lectura en Prevenzo', quien: 'Encargado del SGI', tipo: 'Interna' },
      { que: 'Riesgos de la tarea y controles', a_quien: 'Cuadrilla', cuando: 'Diario, antes de iniciar', como: 'Charla de 5 minutos y AST', quien: 'Supervisor', tipo: 'Interna' },
      { que: 'Indicadores de accidentabilidad', a_quien: 'Mandante', cuando: 'Mensual', como: 'Informe de Prevenzo', quien: 'Prevencionista', tipo: 'Externa' },
      { que: 'Accidente grave o fatal', a_quien: 'Inspección del Trabajo y SEREMI de Salud', cuando: 'De inmediato', como: 'Teléfono y formulario de notificación', quien: 'Gerente o prevencionista', tipo: 'Externa' },
    ],
  },

  proveedores: {
    label: 'Proveedores y contratistas', clause: '8.4', norms: NORM_KEYS, title: (d) => d.proveedor,
    que: 'La evaluación y selección de proveedores y contratistas según criterios de calidad, seguridad y medio ambiente.',
    para: 'ISO 9001 (8.4) pide controlar los procesos externos; ISO 45001 (8.1.4) exige coordinar la seguridad con contratistas; ISO 14001 pide considerar los requisitos ambientales en las compras.',
    tip: 'Evalúa con nota de 0 a 100: desde 80 aprobado, de 60 a 79 condicional (con plan de mejora), bajo 60 rechazado.',
    fields: [t('proveedor', 'Proveedor o contratista', { required: true }), t('servicio', 'Producto o servicio'), ta('criterios', 'Criterios evaluados'), num('nota', 'Nota (0 a 100)'), date('fecha', 'Fecha de evaluación'), sel('sst', '¿Cumple requisitos de seguridad?', ['Sí', 'No', 'No aplica']), t('observaciones', 'Observaciones')],
    computed: { k: 'resultado', label: 'Resultado', type: 'threshold', of: 'nota', bands: [[80, 'Aprobado', 'ok'], [60, 'Condicional', 'warn'], [0, 'Rechazado', 'crit']] },
    columns: ['proveedor', 'servicio', 'nota', 'resultado', 'fecha'],
    checks: (d) => [blank(d.nota) && 'Falta evaluar al proveedor.', d.sst === 'No' && 'No cumple requisitos de seguridad: no debería ingresar a obra sin plan de mejora.'],
    examples: [
      { proveedor: 'Arriendos de Equipos del Sur', servicio: 'Arriendo de grúa y operador', criterios: 'Certificación de equipos, operador acreditado, puntualidad', nota: '85', sst: 'Sí' },
      { proveedor: 'Gestión de Residuos Limpio', servicio: 'Retiro de residuos', criterios: 'Autorización sanitaria, certificados de disposición', nota: '72', sst: 'Sí', observaciones: 'Entregar certificados mensuales.' },
      { proveedor: 'EPP Industrial', servicio: 'Elementos de protección personal', criterios: 'Certificación de calidad de los EPP, plazo de entrega', nota: '90', sst: 'Sí' },
    ],
  },

  cambios: {
    label: 'Gestión del cambio', clause: '8.1', norms: NORM_KEYS, title: (d) => d.cambio,
    que: 'La planificación de cambios (procesos, equipos, personal, instalaciones o normativa) para que no generen riesgos nuevos sin control.',
    para: 'ISO 45001 (8.1.3) e ISO 9001 (6.3 y 8.5.6) lo exigen explícitamente. El auditor buscará un cambio reciente y preguntará cómo se evaluaron sus riesgos.',
    tip: 'Antes de un cambio relevante, revisa la matriz IPER y los aspectos ambientales y deja aquí la aprobación.',
    fields: [ta('cambio', 'Cambio', { required: true }), sel('tipo', 'Tipo', ['Proceso', 'Equipo', 'Personal', 'Instalación', 'Legal', 'Otro']), ta('riesgos', 'Riesgos e impactos identificados'), ta('controles', 'Controles definidos'), user('aprobado_por', 'Aprobado por'), date('fecha', 'Fecha')],
    columns: ['cambio', 'tipo', 'fecha'],
    checks: (d) => [blank(d.riesgos) && 'Evalúa los riesgos del cambio.', blank(d.aprobado_por) && 'Falta la aprobación.'],
    examples: [
      { cambio: 'Incorporación de plataforma elevadora para trabajos en fachada.', tipo: 'Equipo', riesgos: 'Caída de altura, volcamiento, atrapamiento.', controles: 'Operador certificado, check list diario, actualización de IPER.' },
      { cambio: 'Cambio de turno a sistema 7x7.', tipo: 'Personal', riesgos: 'Fatiga y somnolencia.', controles: 'Pausas activas, control de horas de conducción.' },
    ],
  },

  emergencias: {
    label: 'Emergencias y simulacros', clause: '8.2', norms: ['14001', '45001'], title: (d) => `${d.tipo ?? ''} · ${d.escenario ?? ''}`,
    que: 'La preparación y respuesta ante emergencias: escenarios, simulacros y lecciones aprendidas.',
    para: 'ISO 14001 y 45001 exigen probar periódicamente la respuesta (simulacros) y mejorar a partir de los resultados.',
    tip: 'Programa al menos un simulacro al año por obra y escenario principal. Registra el tiempo de respuesta y las mejoras.',
    fields: [sel('escenario', 'Escenario', ['Incendio', 'Sismo', 'Derrame de sustancias', 'Accidente grave', 'Rescate en altura', 'Corte de energía', 'Otro'], { required: true }), sel('tipo', 'Tipo', ['Simulacro', 'Ejercicio de escritorio', 'Emergencia real']), date('fecha', 'Fecha'), t('obra', 'Obra o lugar'), num('participantes', 'Participantes'), t('tiempo', 'Tiempo de respuesta'), ta('resultado', 'Resultado'), ta('mejoras', 'Mejoras identificadas')],
    columns: ['escenario', 'tipo', 'fecha', 'obra', 'tiempo'],
    checks: (d) => [blank(d.mejoras) && 'Registra las mejoras: es lo que el auditor busca.', blank(d.fecha) && 'Indica la fecha.'],
    examples: [
      { escenario: 'Sismo', tipo: 'Simulacro', obra: 'Obra principal', participantes: '45', tiempo: '4 min 30 s', resultado: 'Evacuación completa a zona segura.', mejoras: 'Señalizar segunda vía de evacuación en bodega.' },
      { escenario: 'Derrame de sustancias', tipo: 'Ejercicio de escritorio', obra: 'Taller de mantención', participantes: '8', tiempo: '6 min', resultado: 'Kit antiderrame incompleto.', mejoras: 'Revisión mensual de kits en inspección planeada.' },
    ],
  },

  auditorias: {
    label: 'Auditorías internas', clause: '9.2', norms: NORM_KEYS, title: (d) => d.alcance,
    que: 'El programa de auditorías internas: qué se audita, cuándo, quién y con qué resultado.',
    para: 'Antes de certificar debes haber completado al menos un ciclo de auditoría interna de todas las cláusulas. Los auditores deben ser objetivos (no auditar su propio trabajo).',
    tip: 'Las no conformidades que encuentre la auditoría se registran en "No conformidades" con origen auditoría interna.',
    fields: [date('fecha', 'Fecha', { required: true }), norms(), t('alcance', 'Alcance (procesos y cláusulas)', { required: true }), t('auditor', 'Auditor'), sel('estado', 'Estado', ['Planificada', 'Realizada', 'Informe emitido']), num('nc', 'No conformidades encontradas'), num('obs', 'Observaciones u oportunidades de mejora'), ta('conclusiones', 'Conclusiones')],
    columns: ['fecha', 'alcance', 'auditor', 'estado', 'nc'],
    checks: (d) => [d.estado !== 'Planificada' && blank(d.conclusiones) && 'Registra las conclusiones de la auditoría.', blank(d.auditor) && 'Indica quién audita (debe ser independiente del área).'],
    examples: [
      { fecha: '', normas: ['9001', '14001', '45001'], alcance: 'Cláusulas 4 a 7: contexto, liderazgo, planificación y apoyo', auditor: 'Auditor interno formado', estado: 'Planificada' },
      { fecha: '', normas: ['9001', '14001', '45001'], alcance: 'Cláusulas 8 a 10 en obra: operación, evaluación y mejora', auditor: 'Auditor externo contratado', estado: 'Planificada' },
    ],
  },

  revision: {
    label: 'Revisión por la dirección', clause: '9.3', norms: NORM_KEYS, title: (d) => `Revisión ${d.fecha ?? ''}`,
    que: 'La reunión en la que la alta dirección revisa el sistema: resultados, auditorías, objetivos, riesgos, recursos y decide mejoras.',
    para: 'Es obligatoria antes de certificar. Las normas definen entradas mínimas (estado de acciones previas, cambios del contexto, desempeño, auditorías, oportunidades de mejora) y salidas (decisiones y recursos).',
    tip: 'Usa el botón "Generar entradas" para que Prevenzo arme el resumen con los datos reales del sistema, y luego registra las decisiones.',
    fields: [date('fecha', 'Fecha', { required: true }), t('participantes', 'Participantes'), ta('entradas', 'Entradas revisadas', { rows: 10 }), ta('decisiones', 'Decisiones y acciones'), ta('recursos', 'Recursos asignados'), ta('cambios', 'Cambios al sistema'), date('proxima', 'Próxima revisión')],
    columns: ['fecha', 'participantes', 'proxima'],
    checks: (d) => [blank(d.decisiones) && 'Faltan las decisiones: son la salida obligatoria de la revisión.', blank(d.entradas) && 'Genera o completa las entradas.'],
    examples: [],
  },

  nc: {
    label: 'No conformidades y acciones correctivas', clause: '10.2', norms: NORM_KEYS, title: (d) => d.descripcion,
    que: 'Los incumplimientos de un requisito (norma, ley, procedimiento o cliente), su corrección, la causa raíz y la acción correctiva.',
    para: 'El auditor revisará que se analice la causa, que la acción ataque esa causa y que se verifique su eficacia. Los accidentes también son no conformidades para ISO 45001.',
    tip: 'Usa los 5 porqués: pregunta "¿por qué?" hasta llegar a una causa que puedas controlar. La corrección apaga el incendio; la acción correctiva evita que vuelva a ocurrir.',
    fields: [
      sel('origen', 'Origen', ['Auditoría interna', 'Auditoría externa', 'Reclamo de cliente', 'Inspección', 'Accidente o incidente', 'Requisito legal', 'Participación de trabajadores', 'Otro'], { required: true }),
      norms(), t('clausula', 'Cláusula o requisito'),
      ta('descripcion', 'Descripción de la no conformidad', { required: true }),
      ta('correccion', 'Corrección inmediata'),
      ta('porques', '5 porqués', { rows: 5, placeholder: '1. ¿Por qué? …\n2. ¿Por qué? …\n3. ¿Por qué? …' }),
      t('causa', 'Causa raíz'),
      ta('accion', 'Acción correctiva'),
      user('responsable', 'Responsable'), date('plazo', 'Plazo'),
      sel('estado', 'Estado', ['Abierta', 'En curso', 'Cerrada eficaz', 'Cerrada no eficaz']),
      ta('verificacion', 'Verificación de la eficacia'),
    ],
    columns: ['origen', 'descripcion', 'causa', 'responsable', 'plazo', 'estado'],
    checks: (d, { today }) => [
      blank(d.causa) && 'Analiza la causa raíz (5 porqués) antes de definir la acción.',
      !blank(d.accion) && (blank(d.responsable) || blank(d.plazo)) && 'La acción correctiva necesita responsable y plazo.',
      String(d.estado ?? '').startsWith('Cerrada') && blank(d.verificacion) && 'Para cerrar, registra cómo verificaste la eficacia.',
      !String(d.estado ?? '').startsWith('Cerrada') && !blank(d.plazo) && d.plazo < today && 'El plazo ya venció.',
    ],
    examples: [
      { origen: 'Inspección', normas: ['45001'], clausula: '8.1.2', descripcion: 'Trabajador realizando trabajo en altura sin línea de vida instalada en losa nivel 3.', correccion: 'Se detuvo la tarea y se instaló línea de vida.', porques: '1. ¿Por qué no había línea de vida? No estaba en la planificación del día.\n2. ¿Por qué? La AST no consideró el trabajo en borde de losa.\n3. ¿Por qué? El formato de AST no tiene preguntas de altura.', causa: 'Formato de AST sin verificación de trabajos en altura.', accion: 'Actualizar el formato de AST e instruir a supervisores.', estado: 'Abierta' },
      { origen: 'Reclamo de cliente', normas: ['9001'], clausula: '8.5', descripcion: 'El mandante reclama entrega del informe mensual 10 días tarde.', correccion: 'Se envió el informe.', porques: '1. ¿Por qué tarde? Los datos se consolidan a mano.\n2. ¿Por qué? Las obras envían planillas distintas.', causa: 'Consolidación manual de datos.', accion: 'Generar el informe desde Prevenzo el día 3 de cada mes.', estado: 'En curso' },
    ],
  },

  clientes: {
    label: 'Clientes: satisfacción y reclamos', clause: '9.1', norms: ['9001'], title: (d) => `${d.tipo ?? ''} · ${d.cliente ?? ''}`,
    que: 'La percepción del cliente: encuestas, reclamos, felicitaciones y su respuesta.',
    para: 'ISO 9001 exige hacer seguimiento a la satisfacción del cliente (9.1.2) y gestionar sus reclamos.',
    tip: 'Todo reclamo justificado debería abrir una no conformidad.',
    fields: [t('cliente', 'Cliente', { required: true }), sel('tipo', 'Tipo', ['Encuesta de satisfacción', 'Reclamo', 'Felicitación', 'Sugerencia']), date('fecha', 'Fecha'), ta('descripcion', 'Descripción'), num('puntaje', 'Puntaje (0 a 100)'), ta('respuesta', 'Respuesta'), sel('estado', 'Estado', ['Abierto', 'Respondido', 'Cerrado'])],
    columns: ['cliente', 'tipo', 'fecha', 'puntaje', 'estado'],
    checks: (d) => [d.tipo === 'Reclamo' && blank(d.respuesta) && 'Reclamo sin respuesta.'],
    examples: [
      { cliente: 'Mandante principal', tipo: 'Encuesta de satisfacción', descripcion: 'Encuesta semestral de desempeño del contratista.', puntaje: '84', estado: 'Cerrado' },
      { cliente: 'Mandante principal', tipo: 'Reclamo', descripcion: 'Atraso en la entrega del informe mensual.', estado: 'Abierto' },
    ],
  },

  participacion: {
    label: 'Participación de los trabajadores', clause: '5.4', norms: ['45001'], title: (d) => d.descripcion,
    que: 'Las sugerencias, reportes de peligro, consultas e ideas de la operación, y la respuesta que reciben.',
    para: 'ISO 45001 (5.4) exige la consulta y participación de los trabajadores no directivos, eliminando barreras (miedo a represalias, idioma, falta de tiempo). El auditor entrevistará trabajadores en terreno.',
    tip: 'Comparte el enlace de participación en las charlas: los trabajadores pueden enviar desde su celular, sin cuenta y de forma anónima. Responde en menos de 15 días.',
    fields: [
      sel('tipo', 'Tipo', ['Sugerencia de mejora', 'Reporte de peligro', 'Consulta', 'Idea de meta u objetivo', 'Felicitación'], { required: true }),
      ta('descripcion', 'Descripción', { required: true }),
      t('obra', 'Obra o área'), t('autor', 'Quién la envía (opcional)'),
      sel('estado', 'Estado', ['Recibida', 'En análisis', 'Respondida', 'Implementada', 'Descartada']),
      ta('respuesta', 'Respuesta al trabajador'),
    ],
    columns: ['tipo', 'descripcion', 'obra', 'estado'],
    checks: (d, { record, today }) => [
      ['Recibida', 'En análisis', undefined, ''].includes(d.estado) && daysSince(record?.created_at, today) > 15 && 'Lleva más de 15 días sin respuesta.',
      ['Respondida', 'Implementada', 'Descartada'].includes(d.estado) && blank(d.respuesta) && 'Registra la respuesta que se dio al trabajador.',
    ],
    examples: [
      { tipo: 'Reporte de peligro', descripcion: 'La escalera de acceso al segundo piso tiene un peldaño suelto.', obra: 'Obra principal', autor: 'Anónimo', estado: 'Recibida' },
      { tipo: 'Sugerencia de mejora', descripcion: 'Poner un punto de hidratación con sombra cerca del frente de excavación.', obra: 'Obra principal', autor: 'Cuadrilla de excavación', estado: 'En análisis' },
      { tipo: 'Idea de meta u objetivo', descripcion: 'Meta de cero cortes en las manos este trimestre, con guantes anticorte para todos.', obra: 'Taller', autor: 'Comité paritario', estado: 'Recibida' },
    ],
  },
};

// ───────────── Registros de los programas (Ley Karin, protocolos MINSAL, organismo administrador) ─────────────
const SALUD = ['PREXOR (ruido)', 'PLANESI (sílice)', 'Hipobaria', 'Plaguicidas', 'Otro'];
Object.assign(REGISTERS, {
  karin_denuncias: {
    program: 'karin', perm: 'karin.cases', label: 'Denuncias Ley Karin (confidencial)', clause: '10.2', norms: ['45001'], title: (d) => `${d.tipo ?? ''} · ${d.fecha_recepcion ?? ''}`,
    que: 'El registro reservado de cada denuncia: recepción, medidas de resguardo, aviso a la Inspección del Trabajo, investigación y medidas finales.',
    para: 'Demuestra que cada caso se gestionó dentro de los plazos legales. Solo lo ven quienes tienen el permiso de casos Ley Karin.',
    tip: 'Usa iniciales o códigos, nunca nombres completos ni detalles innecesarios. Prevenzo te avisa cuando un plazo está por vencer.',
    fields: [
      date('fecha_recepcion', 'Fecha de recepción', { required: true }),
      sel('canal', 'Canal', ['Escrita', 'Verbal (con acta)', 'Correo o canal digital', 'Derivada desde la Dirección del Trabajo']),
      sel('tipo', 'Tipo', ['Acoso laboral', 'Acoso sexual', 'Violencia en el trabajo por terceros'], { required: true }),
      t('denunciante', 'Denunciante (iniciales o código)'), t('denunciado', 'Persona denunciada (iniciales o cargo)'),
      ta('resguardo', 'Medidas de resguardo adoptadas', { help: 'Separación de espacios, cambio de jornada, atención psicológica temprana del organismo administrador.' }),
      date('fecha_resguardo', 'Fecha de las medidas de resguardo'),
      sel('decision', 'Quién investiga', ['Investigación interna', 'Derivada a la Dirección del Trabajo']),
      date('fecha_aviso_dt', 'Fecha de aviso a la Inspección del Trabajo'),
      t('investigador', 'Investigador(a)'), date('fecha_inicio', 'Inicio de la investigación'), date('fecha_informe', 'Término e informe final'),
      date('fecha_envio_dt', 'Envío del informe a la Dirección del Trabajo'),
      sel('conclusion', 'Conclusión', ['Se acreditan los hechos', 'No se acreditan los hechos', 'Se acreditan parcialmente']),
      ta('medidas', 'Medidas y sanciones aplicadas'), date('fecha_medidas', 'Fecha de aplicación de medidas'),
      sel('estado', 'Estado', ['Recibida', 'En investigación', 'Enviada a la Dirección del Trabajo', 'Medidas aplicadas', 'Cerrada']),
    ],
    columns: ['fecha_recepcion', 'tipo', 'decision', 'estado'],
    checks: (d, { today }) => {
      const out = [];
      const closed = d.estado === 'Cerrada' || d.estado === 'Medidas aplicadas';
      if (!d.resguardo) out.push('Registra las medidas de resguardo: deben adoptarse de inmediato.');
      const bd = (a, b) => { let x = new Date(`${a}T12:00:00Z`); const e = new Date(`${b}T12:00:00Z`); let k = 0; while (x < e) { x = new Date(x.getTime() + 86400000); const w = x.getUTCDay(); if (w && w !== 6) k++; } return k; };
      if (d.fecha_recepcion && !d.fecha_aviso_dt && d.canal !== 'Derivada desde la Dirección del Trabajo') {
        const used = bd(d.fecha_recepcion, today);
        if (used > 3) out.push(`Venció el plazo de 3 días hábiles para avisar a la Inspección del Trabajo (van ${used}).`);
        else out.push(`Avisa a la Inspección del Trabajo: quedan ${3 - used} día(s) hábil(es).`);
      }
      if (d.decision === 'Investigación interna' && d.fecha_inicio && !d.fecha_informe && !closed) {
        const used = daysSince(d.fecha_inicio, today);
        out.push(used > 30 ? `La investigación supera los 30 días (van ${used}).` : `Investigación en curso: quedan ${30 - used} día(s) del plazo de 30.`);
      }
      if (d.fecha_informe && !d.fecha_envio_dt && d.decision === 'Investigación interna') {
        const used = bd(d.fecha_informe, today);
        out.push(used > 2 ? 'Venció el plazo de 2 días hábiles para enviar el informe a la Dirección del Trabajo.' : 'Envía el informe a la Dirección del Trabajo (plazo: 2 días hábiles).');
      }
      return out;
    },
    examples: [],
  },
  karin_difusion: {
    program: 'karin', label: 'Difusión de canales Ley Karin', clause: '7.4', norms: ['45001'], title: (d) => `${d.medio ?? ''} · ${d.fecha ?? ''}`,
    que: 'Cada vez que se informan a los trabajadores los canales de denuncia y el protocolo.',
    para: 'La ley exige informar los canales al menos cada seis meses: este registro es la evidencia.',
    tip: 'Adjunta la foto del diario mural o el correo enviado.',
    fields: [date('fecha', 'Fecha', { required: true }), sel('medio', 'Medio', ['Charla', 'Correo masivo', 'Diario mural', 'Reglamento interno entregado', 'Intranet o WhatsApp', 'Otro']), num('alcance', 'Trabajadores alcanzados'), t('detalle', 'Detalle'), file('evidencia', 'Evidencia (foto o PDF)')],
    columns: ['fecha', 'medio', 'alcance'],
    checks: (d) => [!d.evidencia && 'Adjunta una evidencia (foto, correo o lista de firmas).'],
    examples: [{ medio: 'Diario mural', alcance: '45', detalle: 'Afiche con canales de denuncia en comedor y oficina de obra.' }],
  },
  prexor_evaluaciones: {
    program: 'prexor', label: 'Evaluaciones de ruido', clause: '9.1', norms: ['45001'], title: (d) => d.puesto,
    que: 'El nivel de ruido medido en cada puesto o grupo de exposición similar.',
    para: 'Define quién entra a vigilancia de salud (sobre 82 dB(A)) y dónde se requieren controles (sobre 85 dB(A)).',
    tip: 'Usa los valores del informe técnico de tu organismo administrador y adjunta el informe en "Informes del organismo".',
    fields: [t('puesto', 'Puesto o grupo de exposición', { required: true }), t('area', 'Área u obra'), num('nivel', 'Nivel de exposición (dB(A) en 8 h)'), num('expuestos', 'Trabajadores expuestos'), date('fecha', 'Fecha de evaluación'), t('evaluador', 'Evaluado por'), ta('controles', 'Medidas de control'), date('reevaluacion', 'Próxima reevaluación')],
    computed: { k: 'resultado', label: 'Resultado', type: 'threshold', of: 'nivel', bands: [[85, 'Sobre 85 dB(A): sobre el límite', 'crit'], [82, '82 a 85 dB(A): nivel de acción', 'warn'], [0, 'Bajo 82 dB(A)', 'ok']] },
    columns: ['puesto', 'area', 'nivel', 'resultado', 'expuestos'],
    checks: (d, { computed }) => [computed && computed.value >= 85 && !d.controles && 'Sobre el límite sin medidas de control.', computed && computed.value >= 82 && !d.reevaluacion && 'Sobre el nivel de acción: programa la reevaluación y la vigilancia de salud de los expuestos.'],
    examples: [{ puesto: 'Operador de esmeril', area: 'Taller', nivel: '91', expuestos: '4', evaluador: 'Organismo administrador', controles: 'Protector tipo fono certificado; encierro acústico del banco de trabajo.' }, { puesto: 'Ayudante de obra gruesa', area: 'Obra', nivel: '83', expuestos: '12', evaluador: 'Organismo administrador' }],
  },
  planesi_evaluaciones: {
    program: 'planesi', label: 'Evaluaciones de sílice', clause: '9.1', norms: ['45001'], title: (d) => d.tarea,
    que: 'La concentración de sílice cristalina respirable medida por tarea, comparada con el límite permisible.',
    para: 'Determina las medidas de control y quién entra a vigilancia de salud.',
    tip: 'Ingresa el resultado y el límite permisible que indica el informe del organismo administrador.',
    fields: [t('tarea', 'Tarea o puesto', { required: true }), t('area', 'Área u obra'), num('concentracion', 'Concentración medida (mg/m³)'), num('limite', 'Límite permisible ponderado (mg/m³)', { help: 'Copia el valor del informe técnico.' }), num('expuestos', 'Trabajadores expuestos'), date('fecha', 'Fecha'), ta('controles', 'Medidas de control')],
    computed: { k: 'relacion', label: 'Relación con el límite', type: 'ratio', of: ['concentracion', 'limite'], bands: [[0.5, 'Bajo el 50% del límite', 'ok'], [1, 'Entre 50% y 100% del límite', 'warn'], [1e9, 'Sobre el límite', 'crit']] },
    columns: ['tarea', 'area', 'concentracion', 'relacion', 'expuestos'],
    checks: (d, { computed }) => [computed && computed.value > 0.5 && !d.controles && 'Exposición relevante sin medidas de control.'],
    examples: [{ tarea: 'Corte de hormigón con sierra', area: 'Obra', concentracion: '0,09', limite: '0,08', expuestos: '3', controles: 'Corte en húmedo y respirador con filtro P100 con prueba de ajuste.' }],
  },
  vigilancia_salud: {
    program: 'minsal', label: 'Vigilancia de salud', clause: '9.1', norms: ['45001'], title: (d) => `${d.trabajador ?? ''} · ${d.protocolo ?? ''}`,
    que: 'Los exámenes de vigilancia de los trabajadores expuestos (audiometrías, radiografías, exámenes de altura o de plaguicidas).',
    para: 'Demuestra que los expuestos están en control con el organismo administrador y cuándo toca el próximo examen.',
    tip: 'Registra solo el resultado general; el detalle médico lo resguarda el organismo administrador.',
    fields: [t('trabajador', 'Trabajador (nombre o RUT)', { required: true }), sel('protocolo', 'Protocolo', SALUD, { required: true }), t('puesto', 'Puesto'), date('fecha', 'Fecha del examen'), sel('tipo', 'Tipo', ['Preocupacional', 'Ocupacional (vigilancia)', 'Egreso']), sel('resultado', 'Resultado', ['Normal', 'En estudio', 'Alterado']), sel('vigencia', 'Vigencia del examen', ['6 meses', '1 año', '2 años', '3 años', 'Según indicación médica']), date('vence', 'Vigente hasta'), date('proxima', 'Próximo control')],
    columns: ['trabajador', 'protocolo', 'fecha', 'resultado', 'vence', 'proxima'],
    checks: (d, { today }) => [d.vence && d.vence < today && 'El examen está vencido: el trabajador debe repetirlo antes de exponerse.', !d.vence && d.fecha && d.vigencia && /mes|año/.test(d.vigencia) && examVence(d.fecha, d.vigencia) < today && `El examen venció (vigencia ${d.vigencia}).`, d.proxima && d.proxima < today && 'El próximo control ya venció.', d.resultado === 'Alterado' && 'Resultado alterado: revisa la reubicación o medidas con el organismo administrador.'],
    examples: [],
  },
  tmert_evaluaciones: {
    program: 'tmert', label: 'Evaluaciones TMERT', clause: '6.1', norms: ['45001'], title: (d) => d.puesto,
    que: 'El resultado de la lista de chequeo TMERT por puesto de trabajo.',
    para: 'Prioriza los puestos en rojo para rediseño y control.',
    tip: 'El resultado lo entrega la lista de chequeo del protocolo: copia el color y los factores críticos.',
    fields: [t('puesto', 'Puesto de trabajo', { required: true }), t('tarea', 'Tarea principal'), date('fecha', 'Fecha'), sel('resultado', 'Resultado', ['Verde', 'Amarillo', 'Rojo'], { required: true }), t('factores', 'Factores críticos (repetitividad, postura, fuerza, recuperación)'), ta('medidas', 'Medidas'), user('responsable', 'Responsable'), date('plazo', 'Plazo'), date('reevaluacion', 'Reevaluación')],
    columns: ['puesto', 'resultado', 'factores', 'plazo'],
    checks: (d) => [d.resultado === 'Rojo' && !d.medidas && 'Puesto en rojo sin medidas de control.', d.resultado === 'Amarillo' && !d.reevaluacion && 'Puesto en amarillo: programa una evaluación avanzada o reevaluación.'],
    examples: [{ puesto: 'Armador de enfierradura', tarea: 'Amarre de fierro', resultado: 'Rojo', factores: 'Repetitividad y postura de muñeca', medidas: 'Amarradora automática y rotación cada 2 horas.' }, { puesto: 'Administrativo de obra', tarea: 'Digitación', resultado: 'Verde' }],
  },
  psicosocial_ceal: {
    program: 'psicosocial', label: 'Aplicaciones CEAL-SM', clause: '6.1', norms: ['45001'], title: (d) => `${d.centro ?? ''} · ${d.fecha ?? ''}`,
    que: 'Cada aplicación del cuestionario CEAL-SM por centro de trabajo, su nivel de riesgo y el plan de intervención.',
    para: 'Es la evidencia del protocolo psicosocial y de la evaluación de riesgos que pide la Ley Karin.',
    tip: 'Adjunta el informe de resultados del organismo administrador en "Informes del organismo".',
    fields: [t('centro', 'Centro de trabajo', { required: true }), date('fecha', 'Fecha de aplicación'), num('participacion', 'Participación (%)'), sel('riesgo', 'Nivel de riesgo', ['Bajo', 'Medio', 'Alto']), ta('dimensiones', 'Dimensiones en riesgo'), ta('plan', 'Plan de intervención'), user('responsable', 'Responsable'), date('reevaluacion', 'Próxima evaluación')],
    columns: ['centro', 'fecha', 'participacion', 'riesgo', 'reevaluacion'],
    checks: (d) => [['Medio', 'Alto'].includes(d.riesgo) && !d.plan && 'Riesgo medio o alto sin plan de intervención.', !d.reevaluacion && 'Define la fecha de la próxima evaluación.'],
    examples: [],
  },
  uv_controles: {
    program: 'uv', label: 'Protección UV por área', clause: '8.1', norms: ['45001'], title: (d) => d.area,
    que: 'Las medidas de protección UV implementadas en cada área o puesto expuesto.',
    para: 'Evidencia del cumplimiento del DS 594 y la Ley 20.096.',
    tip: 'Revisa la temporada (septiembre a marzo) y la reposición de bloqueador.',
    fields: [t('area', 'Área o puesto', { required: true }), num('expuestos', 'Trabajadores expuestos'), sel('indice', '¿Se informa el índice UV diario?', ['Sí', 'No']), sel('bloqueador', '¿Se entrega bloqueador?', ['Sí', 'No']), sel('sombra', '¿Hay sombra o pausas a la sombra?', ['Sí', 'No']), t('epp', 'EPP entregado (legionario, lentes, manga larga)'), date('fecha', 'Fecha de verificación')],
    columns: ['area', 'expuestos', 'indice', 'bloqueador', 'sombra'],
    checks: (d) => [[d.indice, d.bloqueador, d.sombra].includes('No') && 'Falta una medida básica de protección UV.'],
    examples: [{ area: 'Obra gruesa', expuestos: '30', indice: 'Sí', bloqueador: 'Sí', sombra: 'Sí', epp: 'Legionario, lentes UV, polera manga larga' }],
  },
  mmc_evaluaciones: {
    program: 'mmc', label: 'Evaluaciones de manejo manual', clause: '6.1', norms: ['45001'], title: (d) => d.tarea,
    que: 'Las tareas de manejo manual de carga evaluadas con la guía técnica.',
    para: 'Asegura que nadie supere los límites legales y que existan ayudas mecánicas.',
    tip: 'Si la carga supera 25 kg, la tarea debe rediseñarse con ayuda mecánica o entre más personas.',
    fields: [t('tarea', 'Tarea', { required: true }), num('peso', 'Peso de la carga (kg)'), t('frecuencia', 'Frecuencia (veces por hora o turno)'), sel('poblacion', 'Quién la realiza', ['Hombres adultos', 'Incluye mujeres o menores de 18']), sel('resultado', 'Resultado de la guía', ['Aceptable', 'Requiere medidas', 'No aceptable']), ta('medidas', 'Medidas (ayudas mecánicas, reorganización)'), date('fecha', 'Fecha')],
    columns: ['tarea', 'peso', 'resultado', 'fecha'],
    checks: (d) => [Number(d.peso) > 25 && 'Supera los 25 kg del límite legal: usa ayudas mecánicas.', d.poblacion === 'Incluye mujeres o menores de 18' && Number(d.peso) > 20 && 'Supera los 20 kg permitidos para mujeres y menores de 18 años.', d.resultado !== 'Aceptable' && d.resultado && !d.medidas && 'Define medidas para esta tarea.'],
    examples: [{ tarea: 'Descarga de sacos de cemento', peso: '25', frecuencia: '40 por turno', poblacion: 'Hombres adultos', resultado: 'Requiere medidas', medidas: 'Carro de transporte y descarga entre dos personas.' }],
  },
  hipobaria_faenas: {
    program: 'hipobaria', label: 'Faenas en altitud', clause: '6.1', norms: ['45001'], title: (d) => d.faena,
    que: 'Las faenas ubicadas en gran altitud y sus condiciones de exposición.',
    para: 'Define quién requiere exámenes de aptitud y vigilancia por hipobaria.',
    tip: 'Sobre 3.000 m con sistema de turnos aplica la guía técnica de hipobaria.',
    fields: [t('faena', 'Faena', { required: true }), num('altitud', 'Altitud (m s. n. m.)'), num('expuestos', 'Trabajadores expuestos'), t('turno', 'Sistema de turno'), sel('examenes', 'Exámenes de aptitud al día', ['Sí', 'No']), ta('medidas', 'Medidas (aclimatación, oxígeno, hidratación)')],
    computed: { k: 'nivel', label: 'Exposición', type: 'threshold', of: 'altitud', bands: [[3000, '3.000 m o más: aplica la guía', 'crit'], [0, 'Bajo 3.000 m', 'ok']] },
    columns: ['faena', 'altitud', 'nivel', 'expuestos', 'examenes'],
    checks: (d, { computed }) => [computed && computed.value >= 3000 && d.examenes !== 'Sí' && 'Faltan exámenes de aptitud para gran altitud.'],
    examples: [],
  },
  plaguicidas_aplicaciones: {
    program: 'plaguicidas', label: 'Aplicaciones de plaguicidas', clause: '8.1', norms: ['45001', '14001'], title: (d) => `${d.producto ?? ''} · ${d.fecha ?? ''}`,
    que: 'Cada aplicación de plaguicida con su producto, área, aplicador y periodo de reingreso.',
    para: 'Evidencia del control operacional y protege a quienes reingresan al área.',
    tip: 'Revisa la etiqueta y la hoja de seguridad para el periodo de reingreso y el EPP.',
    fields: [date('fecha', 'Fecha', { required: true }), t('producto', 'Producto', { required: true }), t('ingrediente', 'Ingrediente activo'), sel('categoria', 'Categoría toxicológica', ['I a · Extremadamente peligroso', 'I b · Altamente peligroso', 'II · Moderadamente peligroso', 'III · Poco peligroso', 'IV · Normalmente no ofrece peligro']), t('area', 'Área tratada'), t('aplicador', 'Aplicador'), num('reingreso', 'Periodo de reingreso (horas)'), sel('aviso', '¿Se avisó y señalizó?', ['Sí', 'No']), t('epp', 'EPP usado')],
    columns: ['fecha', 'producto', 'categoria', 'area', 'reingreso', 'aviso'],
    checks: (d) => [d.aviso !== 'Sí' && 'Avisa a los trabajadores y señaliza el área antes de aplicar.', !d.reingreso && 'Indica el periodo de reingreso.'],
    examples: [],
  },
  oa_visitas: {
    program: 'organismo', label: 'Visitas del organismo administrador', clause: '9.1', norms: ['45001'], title: (d) => `${d.motivo ?? ''} · ${d.fecha ?? ''}`,
    que: 'Las visitas del experto de tu mutual o del ISL: motivo, recomendaciones y compromisos.',
    para: 'Demuestra la coordinación con el organismo administrador y el cumplimiento de sus recomendaciones (exigible por ley).',
    tip: 'Convierte cada recomendación en una acción con "Crear acción en Hallazgos" para no perderla de vista.',
    fields: [date('fecha', 'Fecha de la visita', { required: true }), t('experto', 'Experto o profesional'), sel('motivo', 'Motivo', ['Asesoría preventiva', 'Evaluación ambiental', 'Capacitación', 'Investigación de accidente', 'Vigilancia de salud', 'Aplicación CEAL-SM', 'Auditoría o revisión', 'Otro'], { required: true }), sel('programa', 'Protocolo o tema', PROGRAM_LABELS_PLACEHOLDER), t('obra', 'Obra'), ta('recomendaciones', 'Recomendaciones prescritas'), ta('compromisos', 'Compromisos de la empresa'), user('responsable', 'Responsable'), date('plazo', 'Plazo'), sel('estado', 'Estado', ['Pendiente', 'En curso', 'Cumplido']), file('acta', 'Acta o informe de la visita (PDF o foto)')],
    columns: ['fecha', 'motivo', 'programa', 'estado', 'plazo'],
    checks: (d, { today }) => [d.recomendaciones && !d.compromisos && 'Registra los compromisos frente a las recomendaciones.', d.estado !== 'Cumplido' && d.plazo && d.plazo < today && 'El plazo de los compromisos venció.', !d.acta && 'Adjunta el acta o informe de la visita.'],
    examples: [],
  },
  oa_informes: {
    program: 'organismo', label: 'Informes del organismo administrador', clause: '9.1', norms: ['45001'], title: (d) => d.titulo,
    que: 'Los informes técnicos que entrega tu organismo administrador: evaluaciones de ruido, sílice, CEAL-SM, TMERT y otros.',
    para: 'Quedan guardados y ordenados por protocolo, listos para el auditor y para la fiscalización.',
    tip: 'Sube el PDF tal como llegó y resume las conclusiones y medidas prescritas.',
    fields: [t('titulo', 'Título del informe', { required: true }), sel('programa', 'Protocolo', PROGRAM_LABELS_PLACEHOLDER, { required: true }), sel('tipo', 'Tipo', ['Evaluación cuantitativa', 'Evaluación cualitativa', 'Resultados CEAL-SM', 'Informe de visita', 'Prescripción de medidas', 'Otro']), date('fecha', 'Fecha del informe'), file('archivo', 'Archivo del informe (PDF)', { required: true }), ta('conclusiones', 'Conclusiones'), ta('medidas', 'Medidas prescritas'), date('plazo', 'Plazo de las medidas')],
    columns: ['titulo', 'programa', 'tipo', 'fecha'],
    checks: (d) => [d.medidas && !d.plazo && 'Indica el plazo de las medidas prescritas.'],
    examples: [],
  },
});

export const REGISTER_KEYS = Object.keys(REGISTERS);

// Normaliza los datos de un registro: solo campos conocidos y con largo acotado.
// custom: personalización de la empresa (opciones, nombres, campos propios; ver form-custom.js).
export function cleanData(register, input, custom = null) {
  const def = custom ? customizeDef(register, custom) : REGISTERS[register];
  const out = {};
  for (const f of def.fields) {
    const v = input?.[f.k];
    if (v === undefined || v === null) continue;
    if (f.type === 'norms') {
      out[f.k] = Array.isArray(v) ? [...new Set(v.map(String).filter((x) => NORM_KEYS.includes(x)))] : [];
    } else if (f.type === 'number') {
      if (String(v).trim() === '') out[f.k] = '';
      else {
        const x = Number(String(v).replace(',', '.'));
        if (Number.isFinite(x)) out[f.k] = String(x);
      }
    } else if (f.type === 'file') {
      out[f.k] = /^[0-9a-f-]{36}$/i.test(String(v)) ? String(v).toLowerCase() : '';
    } else if (f.type === 'date') {
      out[f.k] = /^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? String(v) : '';
    } else if (f.type === 'select') {
      // Se aceptan las opciones propias y las originales (para no perder datos antiguos).
      out[f.k] = f.options.includes(String(v)) || (f.base_options ?? []).includes(String(v)) ? String(v) : '';
    } else {
      out[f.k] = String(v).slice(0, f.type === 'textarea' ? 6000 : 400);
    }
  }
  return out;
}

export function missingRequired(register, data, custom = null) {
  return (custom ? customizeDef(register, custom) : REGISTERS[register]).fields.filter((f) => f.required && blank(f.type === 'norms' ? data[f.k]?.[0] : data[f.k])).map((f) => f.label);
}

export function decorate(register, record, today) {
  const def = REGISTERS[register];
  const data = record.data;
  const computed = computeValue(def.computed, data);
  const warnings = def.checks(data, { computed, today, record }).filter(Boolean);
  return { ...record, title: String(def.title(data) ?? '').slice(0, 200), computed, warnings };
}

// Definiciones para el navegador (sin funciones).
export function publicDefinitions(customs = {}) {
  return Object.fromEntries(Object.entries(REGISTERS).map(([key, base]) => [key, customs[key] ? customizeDef(key, customs[key]) : base]).map(([key, d]) => [key, {
    key, label: d.label, customized: Boolean(customs[key]), clause: d.clause, norms: d.norms, que: d.que, para: d.para, tip: d.tip, program: d.program ?? null, confidential: Boolean(d.perm),
    fields: d.fields, computed: d.computed ?? null, columns: d.columns, has_examples: d.examples.length > 0,
  }]));
}

// ───────────── Personalización por empresa ─────────────
// custom = { labels: {k: 'Nombre'}, options: {k: ['A','B']}, hidden: ['k'], help: {k: 'texto'}, extra: [{ k: 'c_x', label, type, options, required }] }
export const CUSTOM_TYPES = ['text', 'textarea', 'select', 'number', 'date'];
export function customizeDef(register, custom) {
  const def = REGISTERS[register];
  if (!custom) return def;
  const hidden = new Set(custom.hidden ?? []);
  const fields = def.fields
    .filter((f) => f.required || !hidden.has(f.k))
    .map((f) => ({
      ...f,
      label: custom.labels?.[f.k] || f.label,
      ...(custom.help?.[f.k] ? { help: custom.help[f.k] } : {}),
      ...(f.type === 'select' && custom.options?.[f.k]?.length ? { options: custom.options[f.k], base_options: f.options } : {}),
    }));
  for (const x of custom.extra ?? []) fields.push({ k: x.k, label: x.label, type: x.type, ...(x.type === 'select' ? { options: x.options ?? [] } : {}), ...(x.required ? { required: true } : {}), custom: true });
  return { ...def, fields, columns: def.columns.filter((k) => !hidden.has(k) || def.fields.find((f) => f.k === k)?.required) };
}

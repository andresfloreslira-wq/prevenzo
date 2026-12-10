import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { startServer } from './helpers.js';
import { demoSignature } from '../server/lib/demo-signature.js';
import { GUIDES, buildGuidedAst, guideDocData, guideFromFullAst, guideSample, parseGuideAi, suggestFor } from '../server/lib/ast-guide.js';
import { zip } from '../server/lib/zip.js';
import { analyzeDocx, fillDocx, loadDocx, tablesOf } from '../server/lib/docx.js';

const guide = GUIDES.alumbrado;
const allYes = Object.fromEntries(guide.checks.map((c) => [c.id, 'si']));
const answers = (over = {}) => {
  const sug = suggestFor(guide, { types: ['mantencion'], conditions: ['nocturno', 'mt'] });
  return {
    address: 'Av. Carrascal 4567, Quinta Normal', types: ['mantencion'], conditions: ['nocturno', 'mt'], fields: { ot: 'OT-1234', poste: 'P-4521', patente: 'ABCD12', otro: 'x' }, shift: 'noche', weather: ['Despejado', 'Granizo'],
    risks: sug.risks.map((id) => ({ id, measures: guide.risks.find((r) => r.id === id).measures })), epp: sug.epp, checks: allYes,
    steps: sug.steps.map((s) => ({ text: s.text, risk_id: s.risk, risk: guide.risks.find((r) => r.id === s.risk).label, control: s.control })), ...over,
  };
};

test('la guía propone riesgos, pasos y EPP según el trabajo y las condiciones', () => {
  const s = suggestFor(guide, { types: ['mantencion'], conditions: ['nocturno', 'tormenta'] });
  assert.ok(['electrico', 'altura', 'volcamiento', 'atropello', 'caida_objetos', 'fatiga'].every((id) => s.risks.includes(id)));
  assert.equal(s.steps.length, 4);
  assert.ok(s.epp.includes('Arnés de cuerpo completo + estrobo') && s.epp.includes('Guantes dieléctricos (1000 V)'));
  assert.equal(s.stop, true);
  // Cada riesgo y paso de la guía apunta a algo que existe.
  const ids = new Set(guide.risks.map((r) => r.id));
  for (const t of guide.types) { assert.ok(t.risks.every((id) => ids.has(id)), t.id); assert.ok(t.steps.every((x) => ids.has(x.risk)), t.id); }
  for (const c of guide.conditions) assert.ok(c.risks.every((id) => ids.has(id)), c.id);
  for (const r of guide.risks) assert.ok(r.epp.every((e) => guide.epp.includes(e)), r.id);
});

test('arma la AST completa desde lo marcado y la detiene con un «No»', () => {
  const ok = buildGuidedAst(guide, answers(), { emitter: 'J. Muñoz' });
  assert.equal(ok.ast.routine, true);
  assert.equal(ok.topic, 'Mantención / recambio de luminaria');
  assert.match(ok.ast.description, /Av\. Carrascal 4567.*Poste \/ luminaria P-4521.*OT OT-1234.*Turno noche, clima despejado.*red de media tensión/);
  assert.equal(ok.ast.steps[0].rows.length, 6);
  assert.match(ok.ast.steps[0].rows[0].hazard, /\(MR-001 [A-Z]\d\)/);
  assert.ok(ok.ast.steps.every((s) => s.rows.every((r) => r.hazard && r.risk && r.control && r.responsible === 'J. Muñoz')));
  assert.deepEqual(ok.guide.weather, ['Despejado']);
  assert.equal(ok.guide.fields.length, 3);

  const stop = buildGuidedAst(guide, answers({ checks: { ...allYes, c5: 'no' }, stop: { motives: ['Sin bloqueo / sin verificar tensión'], note: 'Detector sin batería' } }), { emitter: 'J. Muñoz' });
  assert.equal(stop.ast.routine, false);
  assert.equal(stop.stopped, true);
  assert.equal(stop.failed.length, 1);
  assert.throws(() => buildGuidedAst(guide, answers({ checks: { ...allYes, c5: 'no' } }), { emitter: 'x' }), /motivo de la detención/);
  assert.throws(() => buildGuidedAst(guide, answers({ checks: { c1: 'si' } }), { emitter: 'x' }), /Responde todas/);
  assert.throws(() => buildGuidedAst(guide, answers({ risks: [{ id: 'electrico', measures: ['inventada'] }] }), { emitter: 'x' }), /al menos una medida/);
  assert.throws(() => buildGuidedAst(guide, answers({ types: ['otro'] }), { emitter: 'x' }), /Describe el otro trabajo/);
  assert.equal(buildGuidedAst(guide, answers({ types: ['otro'], other: 'Retiro de pasacalle navideño' }), { emitter: 'x' }).ast.routine, false);
});

test('la respuesta de la IA se filtra contra el catálogo', () => {
  const p = parseGuideAi(guide, 'ok {"risks":["uv","inventado"],"extra_measures":{"atropello":["Cerrar la pista con el camión","Paletero","a","b"],"zzz":["x"]},"steps":[{"text":"Subir","risk_id":"altura","risk":"Caer","control":"Arnés"},{"text":"x"}],"alerts":["DETENERSE: viento","b","c","d"]}');
  assert.deepEqual(p.risks, ['uv']);
  assert.deepEqual(p.extra_measures, { atropello: ['Cerrar la pista con el camión'] });
  assert.equal(p.steps.length, 1);
  assert.equal(p.alerts.length, 3);
  assert.equal(parseGuideAi(guide, 'no es json'), null);
});

let app; let admin; let sup;
before(async () => { app = await startServer(); admin = await app.client('admin@demo.hseq.cl'); sup = await app.client('munoz@demo.hseq.cl'); });
after(() => app.close());

test('con la guía activa, la AST guiada se emite, queda vigente y guarda lo marcado', async () => {
  const none = await sup.post('/api/ast/guide/assist', { types: ['mantencion'] });
  assert.equal(none.status, 404);
  const cur = (await admin.get('/api/ast/template')).json.template;
  const put = await admin.put('/api/form-custom/ast', { ...cur, guide: 'alumbrado' });
  assert.equal(put.status, 200, put.text);
  const meta = (await sup.get('/api/ast/template')).json;
  assert.equal(meta.guide.key, 'alumbrado');
  const help = await sup.post('/api/ast/guide/assist', { types: ['mantencion'], conditions: ['calor'], risks: ['electrico'] });
  assert.equal(help.status, 200, help.text);
  assert.equal(help.json.source, 'reglas');
  assert.ok(help.json.risks.includes('uv') && !help.json.risks.includes('electrico'));

  const site = app.db.prepare('SELECT id FROM sites LIMIT 1').get().id;
  const worker = app.db.prepare('SELECT id FROM workers WHERE active = 1 LIMIT 1').get().id;
  const post = (g) => sup.post('/api/charlas', { id: randomUUID(), site_id: site, kind: 'ast', performed_at: new Date().toISOString(), attendees: [{ worker_id: worker, signature: demoSignature('X') }], ast: { guide: g } });
  const r = await post(answers());
  assert.equal(r.status, 201, r.text);
  assert.equal(r.json.status, 'vigente');
  const det = (await sup.get(`/api/charlas/${r.json.id}`)).json;
  assert.equal(det.topic, 'Mantención / recambio de luminaria');
  assert.equal(det.ast.guide.checks.length, 9);
  assert.equal(det.ast.guide.risks.length, 6);
  const pdf = await sup.get(`/api/reports/ast/${r.json.id}`);
  assert.equal(pdf.status, 200);
  assert.match(pdf.text, /Verificación antes de iniciar/);

  const stop = await post(answers({ checks: { ...allYes, c7: 'no' }, stop: { motives: ['Clima adverso'], note: '' } }));
  assert.equal(stop.status, 201, stop.text);
  assert.equal(stop.json.status, 'pendiente_autorizacion');
  const bad = await post(answers({ address: '' }));
  assert.equal(bad.status, 400);
});

// Word mínimo con casillas ☐: cada celda es una lista de párrafos y cada párrafo, una lista de trozos de texto.
function boxDocx(tables) {
  const para = (runs) => `<w:p>${[].concat(runs).map((t) => `<w:r><w:rPr><w:sz w:val="16"/></w:rPr><w:t xml:space="preserve">${t}</w:t></w:r>`).join('')}</w:p>`;
  const cell = (c) => `<w:tc><w:tcPr><w:tcW w:w="2400" w:type="dxa"/></w:tcPr>${(Array.isArray(c) ? c : [[c]]).map(para).join('')}</w:tc>`;
  const body = tables.map((rows) => `<w:tbl><w:tblGrid>${'<w:gridCol w:w="2400"/>'.repeat(5)}</w:tblGrid>${rows.map((r) => `<w:tr>${r.map(cell).join('')}</w:tr>`).join('')}</w:tbl><w:p/>`).join('');
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
  return zip([
    { name: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>' },
    { name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>' },
    { name: 'word/_rels/document.xml.rels', data: '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>' },
    { name: 'word/document.xml', data: `<?xml version="1.0" encoding="UTF-8"?><w:document ${W}><w:body>${body}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/></w:sectPr></w:body></w:document>` },
  ]);
}
const box = (...labels) => [labels.flatMap((l) => ['☐ ', `${l}   `])];

test('el Word de la AST se llena marcando cada casilla por su texto', () => {
  const word = boxDocx([
    [[[['FECHA'], ['___ / ___ / _____']], [['HORA INICIO'], ['___ : ___']], 'N° OT / FOLIO MANDANTE'], ['COMUNA / DIRECCIÓN EXACTA DEL TRABAJO', 'SUPERVISOR A CARGO', [['TURNO'], ...box('Día', 'Noche')]]],
    [[box('Mantención / recambio de luminaria'), box('Montaje o retiro de poste'), box('Otro: ____________')]],
    [[box('Trabajo nocturno'), box('Red de media tensión (MT) cerca'), box('Viento fuerte')]],
    [['RIESGO (cód. matriz MR-001)', 'MEDIDAS DE CONTROL QUE SE APLICARÁN'],
      [[['☐ ', 'Contacto eléctrico (baja o media tensión)', '  F1']], box('5 reglas de oro', 'Detector de tensión probado', 'Vigía dedicado')],
      [[['☐ ', 'Proyección de partículas', '  H2']], box('Lentes de seguridad', 'Careta facial (esmeril, corte)')],
      [box('Otro: ________'), '']],
    [[box('Lentes de seguridad'), box('Careta facial antiarco'), box('Guantes dieléctricos (1000 V)')]],
    [['PREGUNTA', 'SÍ', 'NO', 'N/A'], [`1. ${guide.checks[0].text}`, '☐', '☐', '☐'], [`2. ${guide.checks[1].text}`, '☐', '☐', '☐']],
    [['N°', 'PASO (¿QUÉ VOY A HACER?)', 'RIESGO PRINCIPAL (¿QUÉ PUEDE PASAR?)', 'CONTROL (¿CÓMO LO EVITO?)'], ['Ej.', 'Subir en canastillo', 'Acercarse a la red', 'Vigía dedicado'], ['1', '', '', ''], ['2', '', '', '']],
    [['¿Se aplicó hoy?', box('No fue necesario', 'Sí → complete abajo')], ['Motivo de la detención', box('Clima adverso', 'Otro: ______')], ['Qué se corrigió', ''], ['Reanudación autorizada por', 'Nombre: ____________    Hora: ___ : ___    Firma: __________']],
    [['N°', 'NOMBRE COMPLETO', 'RUT', 'CARGO', 'FIRMA'], ['1', '', '', '', ''], [[['SUPERVISOR QUE REVISA Y APRUEBA EL AST'], ['Nombre:                         Firma:']]]],
  ]);
  const a = analyzeDocx(word);
  const mapping = { fields: a.fields, marks: a.marks, attendees: a.attendees, checklist: a.checklist, rules: {} };
  const fill = (over, who = {}) => {
    const built = buildGuidedAst(guide, answers(over), { emitter: 'Carla Soto' });
    const data = { fields: { fecha: '26-11-2026' }, attendees: [{ name: 'Juan Pérez', rut: '11.111.111-1', cargo: 'Maestro eléctrico', firma: demoSignature(1) }, { name: 'Luis Tapia', rut: '22.222.222-2', cargo: 'Ayudante', firma: null }],
      guide: guideDocData(guide, { ...built.ast, guide: built.guide }, { emitter: 'Carla Soto', signature: demoSignature(2), date: '26-11-2026', start: '21:15', end: null, authorizer: null, ...who }) };
    const out = fillDocx(word, mapping, data);
    return { out, t: tablesOf(loadDocx(out).root).map((tb) => tb.rows.map((r) => r.cells.map((c) => c.text.replace(/\s+/g, ' ')))) };
  };

  const sug = suggestFor(guide, { types: ['mantencion'], conditions: ['nocturno', 'mt'] });
  const { out, t } = fill({
    types: ['mantencion', 'otro'], other: 'Reposición de tapa de registro', notes: 'Poste con base oxidada',
    risks: [{ id: 'electrico', measures: ['5 reglas de oro', 'Vigía dedicado'], extra: ['Tablero con candado propio'] }, ...sug.risks.filter((id) => id !== 'electrico').map((id) => ({ id, measures: guide.risks.find((r) => r.id === id).measures })),
      { custom: true, label: 'Caídas al mismo nivel', code: 'A1', measures: ['Orden y aseo'] }],
    epp: ['Lentes de seguridad', 'Guantes dieléctricos (1000 V)', 'Linterna frontal'], checks: { ...allYes, c2: 'na' },
  });
  // Datos del trabajo, cada uno en el recuadro de su etiqueta (la fecha no se repite).
  assert.deepEqual(t[0][0], ['FECHA 26-11-2026', 'HORA INICIO 21:15', 'N° OT / FOLIO MANDANTE OT-1234']);
  assert.match(t[0][1][0], /TRABAJO Av\. Carrascal 4567/);
  assert.match(t[0][1][1], /Carla Soto/);
  assert.match(t[0][1][2], /☐ Día ☒ Noche/);
  // Tipo de trabajo y «Otro» con su texto; condiciones del lugar.
  assert.deepEqual(t[1][0].map((x) => x.trim()), ['☒ Mantención / recambio de luminaria', '☐ Montaje o retiro de poste', '☒ Otro: Reposición de tapa de registro']);
  assert.deepEqual(t[2][0].map((x) => x[0]), ['☒', '☒', '☐']);
  // Riesgos: solo las medidas elegidas; la medida propia se agrega; el riesgo de la matriz va en «Otro».
  assert.match(t[3][1][0], /^☒ Contacto eléctrico/);
  assert.match(t[3][1][1], /☒ 5 reglas de oro ☐ Detector de tensión probado ☒ Vigía dedicado.*☒ Tablero con candado propio/);
  assert.deepEqual(t[3][2].map((x) => x.trim()), ['☐ Proyección de partículas H2', '☐ Lentes de seguridad ☐ Careta facial (esmeril, corte)']);
  assert.deepEqual(t[3][3].map((x) => x.trim()), ['☒ Otro: Caídas al mismo nivel (A1)', '☒ Orden y aseo']);
  // EPP: el mismo texto que una medida se marca solo en su tabla.
  assert.deepEqual(t[4][0].map((x) => x[0]), ['☒', '☐', '☒']);
  // Verificación, pasos (con filas nuevas) y cuadrilla con firma.
  assert.deepEqual(t[5].slice(1).map((r) => r.slice(1).join('')), ['☒☐☐', '☐☐☒']);
  assert.equal(t[6].length, 2 + sug.steps.length);
  assert.deepEqual(t[6][2].slice(0, 2), ['1', sug.steps[0].text]);
  assert.equal(t[6].at(-1)[0], String(sug.steps.length));
  assert.match(t[7][0][1], /☒ No fue necesario ☐ Sí/);
  assert.deepEqual(t[8][2].slice(0, 4), ['2', 'Luis Tapia', '22.222.222-2', 'Ayudante']);
  assert.match(t[8][3][0], /Nombre: Carla Soto\s+Firma:/);
  const xml = loadDocx(out).files.get('word/document.xml').toString('utf8');
  assert.equal((xml.match(/<w:drawing>/g) ?? []).length, 2);
  assert.match(xml, /Observaciones: Poste con base oxidada/);
  assert.match(xml, /Otro EPP: Linterna frontal/);

  // Trabajo detenido: motivo, lo corregido y quien autoriza la reanudación.
  const s = fill({ checks: { ...allYes, c1: 'no' }, stop: { motives: ['Clima adverso', 'Otro'], note: 'Detector sin batería' } },
    { authorizer: { name: 'Andrés Flores', signature: demoSignature(3), time: '21:50', note: 'Se cambió la batería', prevention: true } }).t;
  assert.match(s[7][0][1], /☐ No fue necesario ☒ Sí/);
  assert.match(s[7][1][1], /☒ Clima adverso ☒ Otro: Detector sin batería/);
  assert.equal(s[7][2][1], 'Se cambió la batería');
  assert.match(s[7][3][1], /Nombre: Andrés Flores\s+Hora: 21:50\s+Firma:/);

  // AST hecha con el «formato completo»: dirección, OT, turno, riesgos reconocidos y pasos en su sección (no en «Qué se corrigió»).
  const full = { area: 'Las Torquesas 1234', description: 'Cambio de luminaria', extra: { c_n_de_ot: '22', c_turno: 'Noche 20:00' }, epp: [],
    steps: [{ text: 'Inspeccionar arnés y punto de anclaje', rows: [{ hazard: 'Equipos o circuitos energizados', risk: 'Contacto eléctrico directo', control: 'Detector de tensión; Guantes dieléctricos' }] }] };
  const fg = guideFromFullAst(guide, full, { topic: 'Recambio de luminaria', hour: 21 });
  const fo = fillDocx(word, mapping, { fields: {}, attendees: [], guide: guideDocData(guide, { ...full, guide: fg, steps: [{ text: '', rows: [] }, ...full.steps] }, { emitter: 'Carla Soto', date: '04-12-2026', start: '21:00', authorizer: null }) });
  const ft = tablesOf(loadDocx(fo).root).map((tb) => tb.rows.map((r) => r.cells.map((c) => c.text.replace(/\s+/g, ' '))));
  assert.match(ft[0][0][2], /OT \/ FOLIO MANDANTE 22/);
  assert.match(ft[0][1][0], /Las Torquesas 1234/);
  assert.match(ft[0][1][2], /☐ Día ☒ Noche/);
  assert.match(ft[1][0][2], /☒ Otro: Recambio de luminaria/);
  assert.match(ft[3][1][0], /^☒ Contacto eléctrico/);
  assert.deepEqual(ft[6][2].slice(0, 4), ['1', 'Inspeccionar arnés y punto de anclaje', 'Equipos o circuitos energizados', 'Detector de tensión; Guantes dieléctricos']);
  assert.equal(ft[7][2][1], '');

  // La AST de ejemplo de la vista previa se arma sin errores.
  assert.ok(guideDocData(guide, guideSample(guide), { emitter: 'x', authorizer: null }).rows.some((r) => r.on));
});

test('el formato Word de la AST se descarga lleno y su vista previa muestra una AST de ejemplo', async () => {
  const word = boxDocx([
    [[[['FECHA'], ['___ / ___ / _____']], 'N° OT / FOLIO MANDANTE']],
    [[box('Mantención / recambio de luminaria'), box('Montaje o retiro de poste')]],
    [['N°', 'NOMBRE COMPLETO', 'RUT', 'CARGO', 'FIRMA'], ['1', '', '', '', '']],
  ]);
  const up = await admin.post('/api/forms', { data_url: `data:application/vnd.openxmlformats-officedocument.wordprocessingml.document;base64,${word.toString('base64')}`, filename: 'F020.docx', kind: 'ast' });
  assert.equal(up.status, 201, up.text);
  const id = app.db.prepare("SELECT c.id FROM charlas c JOIN ast_records a ON a.charla_id = c.id WHERE a.guide_json IS NOT NULL AND a.status = 'vigente' LIMIT 1").get().id;
  const html = await sup.get(`/api/forms/${up.json.id}/fill?charla=${id}`);
  assert.equal(html.status, 200, html.text);
  const plain = (r) => r.text.replace(/<[^>]+>/g, '');
  assert.match(plain(html), /☒ Mantención \/ recambio de luminaria/);
  assert.match(plain(html), /OT-1234/);
  assert.doesNotMatch(plain(html), /☒ Montaje/);
  const docx = await sup.get(`/api/forms/${up.json.id}/fill?charla=${id}&format=docx`);
  assert.equal(docx.status, 200);
  // Campos sueltos mal asignados (p. ej. por la IA) no pisan lo que escribe la guía; el editor avisa que lo llena la guía.
  const det = (await admin.get(`/api/forms/${up.json.id}`)).json;
  assert.equal(det.guide.key, 'alumbrado');
  const patch = await admin.patch(`/api/forms/${up.json.id}`, { mapping: { ...det.mapping, fields: [...det.mapping.fields, { key: 'comentarios', label: '', at: { t: 0, r: 0, c: 1 } }] } });
  assert.equal(patch.status, 200, patch.text);
  const again = await sup.get(`/api/forms/${up.json.id}/fill?charla=${id}`);
  assert.match(plain(again), /N° OT \/ FOLIO MANDANTE\s*OT-1234/);
  assert.doesNotMatch(plain(again), /Antes de iniciar/);
  const sample = await admin.get(`/api/forms/${up.json.id}/sample`);
  assert.equal(sample.status, 200, sample.text);
  assert.match(plain(sample), /☒ Mantención \/ recambio de luminaria/);
});

test('AST REG-SSTMA-012 (B&M): el Word se llena solo con condiciones, riesgos previstos, etapas, firmas y asistencia', async () => {
  const { readFileSync } = await import('node:fs');
  const lc = GUIDES.alumbrado_lc;
  assert.ok(!JSON.stringify(lc).includes('5 reglas de oro'));
  const word = readFileSync(new URL('../server/formats/REG-SSTMA-012.docx', import.meta.url));
  const a = analyzeDocx(word);
  const mapping = { fields: a.fields, marks: a.marks, attendees: a.attendees, checklist: a.checklist, rules: {} };
  const sug = suggestFor(lc, { types: ['mantencion'], conditions: ['carretera', 'peatonal', 'nocturno'] });
  const built = buildGuidedAst(lc, {
    address: 'Av. Apoquindo 3000, Las Condes', types: ['mantencion'], conditions: ['carretera', 'peatonal', 'nocturno'], fields: { permiso: 'PT-0045', ot: 'OT-9' },
    shift: 'noche', weather: ['Despejado'], risks: sug.risks.map((id) => ({ id, measures: lc.risks.find((r) => r.id === id).measures.slice(0, 2) })), epp: sug.epp,
    checks: Object.fromEntries(lc.checks.map((c) => [c.id, 'si'])),
    steps: sug.steps.map((s) => ({ text: s.text, risk_id: s.risk, risk: s.harm ?? lc.risks.find((r) => r.id === s.risk).label, control: s.control })),
  }, { emitter: 'José Urcia' });
  const data = { fields: {}, attendees: [{ name: 'Luis Tapia', rut: '19.879.647-6', firma: demoSignature(1) }, { name: 'José Rivas', rut: '9.711.806-K', firma: demoSignature(2) }],
    guide: guideDocData(lc, { ...built.ast, guide: built.guide }, { emitter: 'José Urcia', signature: demoSignature(3), date: '10-12-2026', start: '21:10', end: '23:40', site: 'Municipalidad Las Condes', authorizer: null }) };
  // 8 personas: 5 a la izquierda y 3 a la derecha, sin agregar filas.
  for (let k = 3; k <= 8; k++) data.attendees.push({ name: `Persona ${k}`, rut: `${k}.111.111-1`, firma: demoSignature(k) });
  const out = fillDocx(word, mapping, data);
  const t = tablesOf(loadDocx(out).root).map((tb) => tb.rows.map((r) => r.cells.map((c) => c.text.replace(/\s+/g, ' ').trim())));
  assert.equal(t[0][0][0], 'FECHA: 10-12-2026');
  assert.equal(t[0][0][1], 'OBRA/PROYECTO: Municipalidad Las Condes');
  assert.match(t[0][1][0], /^ACTIVIDAD: Mantención \/ recambio de luminaria/);
  assert.equal(t[0][1][1], 'Nº DE PERMISO DE TRABAJO: PT-0045');
  assert.equal(t[0][2][0], 'SUPERVISOR: José Urcia');
  assert.equal(t[0][3][0], 'UBICACIÓN: Av. Apoquindo 3000, Las Condes');
  assert.equal(t[0][3][1], 'HORA DE INICIO: 21:10');
  assert.equal(t[0][3][2], 'HORA TÉRMINO: 23:40');
  assert.ok(t[0][5][0] && t[0][5][1] && t[0][5][2], 'primera etapa con riesgo y medidas');
  const mark = (table, label) => { for (const r of t[table]) { const i = r.indexOf(label); if (i > 0) return r[i - 1]; } return null; };
  assert.equal(mark(1, 'Carreteras de alta velocidad o mucho tránsito'), '☒');
  assert.equal(mark(1, 'Alto flujo tránsito peatonal'), '☒');
  assert.equal(mark(1, 'Barrio potencialmente peligroso'), '☐');
  assert.equal(mark(2, 'Caída a distinto nivel'), '☒');
  assert.equal(mark(2, 'Contactos eléctricos (directo / indirecto, cortocircuito)'), '☒');
  assert.equal(mark(2, 'Sustancias tóxicas'), '☐');
  assert.equal(t[2].at(-1)[0], '☒');
  assert.match(t[2].at(-1)[1], /Otros riesgos: .*Fatiga/);
  assert.equal(t[3][1][0], 'N°', 'columna con el número de cada persona');
  assert.deepEqual(t[3][2].slice(0, 2), ['1', 'Luis Tapia']);
  assert.equal(t[3][3][2], '9.711.806-K');
  assert.deepEqual(t[3][2].slice(4, 6), ['6', 'Persona 6']);
  assert.equal(t[3][4][5], 'Persona 8');
  assert.equal(t[3].length, 7);
  assert.equal(t[4][0][0], 'OBSERVACIONES', 'el título queda solo');
  assert.match(t[4][1][0], /Trabajo nocturno/, 'las observaciones van en el recuadro de abajo');
  assert.match(t[0][5][1], /Atropello/, 'la etapa explica qué puede pasar');
  assert.ok(t[0][5][2].length > 150, 'la etapa trae medidas completas');
  const xml = loadDocx(out).files.get('word/document.xml').toString();
  assert.ok((xml.match(/prevenzo_firma|rIdPrevenzo/g) ?? []).length >= 3, 'firma del supervisor y de los asistentes');
});

test('AST REG-SSTMA-012: los riesgos previstos y «Otros riesgos» marcados por el técnico van al Word', async () => {
  const { readFileSync } = await import('node:fs');
  const lc = GUIDES.alumbrado_lc;
  const word = readFileSync(new URL('../server/formats/REG-SSTMA-012.docx', import.meta.url));
  const a = analyzeDocx(word);
  const sug = suggestFor(lc, { types: ['mantencion'], conditions: ['carretera'] });
  const built = buildGuidedAst(lc, {
    address: 'Av. Las Condes 100', types: ['mantencion'], conditions: ['carretera'], fields: {}, shift: 'noche', weather: [], notes: 'Vecino pidió aviso',
    risks: sug.risks.map((id) => ({ id, measures: lc.risks.find((r) => r.id === id).measures.slice(0, 1) })), epp: sug.epp, checks: {},
    steps: sug.steps.map((s) => ({ text: s.text, risk_id: s.risk, risk: 'x', control: s.control })),
    prev: ['Izaje de cargas', 'Esfuerzos'], prev_other: 'Ruido de tránsito',
  }, { emitter: 'José Urcia' });
  const out = fillDocx(word, { fields: a.fields, marks: a.marks, attendees: a.attendees, checklist: a.checklist, rules: {} },
    { fields: {}, attendees: [], guide: guideDocData(lc, { ...built.ast, guide: built.guide }, { emitter: 'José Urcia', date: '10-12-2026', start: '21:00', authorizer: null }) });
  const t = tablesOf(loadDocx(out).root).map((tb) => tb.rows.map((r) => r.cells.map((c) => c.text.replace(/\s+/g, ' ').trim())));
  const mark = (label) => { for (const r of t[2]) { const i = r.indexOf(label); if (i > 0) return r[i - 1]; } return null; };
  assert.equal(mark('Izaje de cargas'), '☒');
  assert.equal(mark('Esfuerzos'), '☒');
  assert.equal(mark('Caída a distinto nivel'), '☐');
  assert.match(t[2].at(-1)[1], /Otros riesgos: Ruido de tránsito/);
  assert.match(t[4].flat().join(' '), /Vecino pidió aviso/);
});

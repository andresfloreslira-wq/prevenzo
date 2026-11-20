// Datos de demostración del SGI: un sistema a medio implementar para mostrar la ruta, el corrector y el asistente.
import { randomUUID } from 'node:crypto';
import { REGISTERS, cleanData } from './sgi-registers.js';
import { TEMPLATES, fillTemplate } from './sgi-templates.js';
import { gatherFacts, getSgiSettings, proposeGoals } from './sgi.js';
import { addDaysISO } from './rules.js';

function add(db, orgId, register, data, userId, source = 'ejemplo', createdAt = null) {
  const number = db.prepare('SELECT COALESCE(MAX(number),0)+1 AS n FROM sgi_records WHERE org_id = ? AND register = ?').get(orgId, register).n;
  db.prepare(`INSERT INTO sgi_records (id, org_id, register, number, data_json, source, created_by, updated_by${createdAt ? ', created_at, updated_at' : ''}) VALUES (?,?,?,?,?,?,?,?${createdAt ? ',?,?' : ''})`)
    .run(randomUUID(), orgId, register, number, JSON.stringify(cleanData(register, data)), source, userId, userId, ...(createdAt ? [createdAt, createdAt] : []));
}

function doc(db, orgId, key, userId, { approve = false, status = 'borrador', at, readers = [] } = {}) {
  const tpl = TEMPLATES.find((x) => x.key === key);
  const org = db.prepare('SELECT name FROM organizations WHERE id = ?').get(orgId);
  const settings = getSgiSettings(db, orgId);
  const id = randomUUID();
  const content = fillTemplate(tpl.content, { empresa: org.name, alcance: settings.scope, fecha: at.slice(0, 10) });
  db.prepare('INSERT INTO sgi_documents (id, org_id, code, title, kind, clauses_json, content, template, owner_id, created_by, status, version, approved_at, approved_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(id, orgId, tpl.code, tpl.title, tpl.kind, JSON.stringify(tpl.clauses), content, tpl.key, userId, userId, approve ? 'aprobado' : status, approve ? 1 : 0, approve ? at : null, approve ? userId : null);
  if (approve) {
    db.prepare('INSERT INTO sgi_doc_versions (id, doc_id, version, title, content, change_note, approved_by, approved_at) VALUES (?,?,?,?,?,?,?,?)').run(randomUUID(), id, 1, tpl.title, content, 'Emisión inicial', userId, at);
    for (const u of readers) db.prepare('INSERT OR IGNORE INTO sgi_doc_reads (doc_id, user_id, version, read_at) VALUES (?,?,?,?)').run(id, u, 1, at);
  }
}

export function seedSgi(db, { orgId, users, today }) {
  if (db.prepare('SELECT 1 FROM sgi_records WHERE org_id = ? LIMIT 1').get(orgId)) return false;
  const prev = users.prevencion ?? Object.values(users)[0];
  const boss = users.gerencia ?? prev;
  getSgiSettings(db, orgId);
  db.prepare('UPDATE sgi_settings SET scope = ? WHERE org_id = ?').run('Servicios de construcción y montaje industrial en las obras activas de la empresa y su oficina central de Santiago.', orgId);

  for (const ex of REGISTERS.contexto.examples) add(db, orgId, 'contexto', ex, prev);
  for (const ex of REGISTERS.partes.examples.slice(0, 5)) add(db, orgId, 'partes', ex, prev);
  REGISTERS.legal.examples.forEach((ex, i) => add(db, orgId, 'legal', { ...ex, ...(i < 4 ? { cumplimiento: i === 2 ? 'Cumple parcialmente' : 'Cumple', evaluado: addDaysISO(today, -20) } : {}) }, prev));
  REGISTERS.riesgos.examples.forEach((ex, i) => add(db, orgId, 'riesgos', { ...ex, ...(i < 3 ? { responsable: prev, plazo: addDaysISO(today, 60 + i * 30) } : {}) }, prev));
  for (const ex of REGISTERS.aspectos.examples.slice(0, 3)) add(db, orgId, 'aspectos', ex, prev);
  for (const ex of REGISTERS.comunicaciones.examples.slice(0, 2)) add(db, orgId, 'comunicaciones', ex, prev);
  add(db, orgId, 'nc', { ...REGISTERS.nc.examples[0], responsable: users.munoz ?? prev, plazo: addDaysISO(today, 10) }, prev);

  const parts = [
    [REGISTERS.participacion.examples[0], -20, null],
    [REGISTERS.participacion.examples[1], -6, { estado: 'Implementada', respuesta: 'Se instaló un toldo con dispensador de agua junto a la excavación. ¡Gracias por la idea!' }],
    [REGISTERS.participacion.examples[2], -2, null],
  ];
  for (const [ex, back, extra] of parts) add(db, orgId, 'participacion', { ...ex, ...(extra ?? {}) }, null, 'publico', `${addDaysISO(today, back)}T14:00:00.000Z`);

  const at = `${addDaysISO(today, -15)}T15:00:00.000Z`;
  doc(db, orgId, 'politica', boss, { approve: true, at, readers: [boss, prev, users.munoz].filter(Boolean) });
  doc(db, orgId, 'control_documentos', prev, { approve: true, at });
  doc(db, orgId, 'iper', prev, { status: 'en_revision', at });
  doc(db, orgId, 'emergencias', prev, { at });

  const facts = gatherFacts(db, orgId, today);
  for (const g of proposeGoals(facts).slice(0, 2)) {
    const { _why, ...data } = g;
    add(db, orgId, 'objetivos', { ...data, responsable: prev }, prev, 'asistente');
  }
  return true;
}

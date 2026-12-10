import { randomUUID } from 'node:crypto';
import { HttpError, Reply } from '../lib/http.js';
import { tx } from '../db.js';
import { csvToObjects } from '../lib/csv.js';
import { readXlsx } from '../lib/xlsx-read.js';
import { toXlsx, XLSX_MIME } from '../lib/xlsx.js';
import { int, isoDate, isValidIsoDate, str, uuid, bool } from '../lib/validate.js';
import { formatRut, isValidRut, normalizeRut } from '../lib/rut.js';
import { DOCUMENT_TYPES, checkSignature, decodeDataUrl, storeUpload } from '../lib/uploads.js';
import { loadStored } from '../lib/archive.js';
import { jpegsToPdf } from '../lib/jpeg-pdf.js';
import { listWorkers, requiredDocTypes } from '../lib/people.js';
import { requireSite, scopeClause } from '../lib/queries.js';
import { can } from '../lib/rules.js';
import { readGps } from '../lib/gps-block.js';
import { WORKER_SIZES, guessSizeKind, workerSizes } from '../lib/bodega.js';
import { BLOOD_TYPES, EPP_MOTIVOS, HEALTH_SYSTEMS, eppTrace, workerHealth, workerProfile } from '../lib/worker-profile.js';

const MAX_IMPORT_ROWS = 2000;

// Acepta AAAA-MM-DD, DD-MM-AAAA y DD/MM/AAAA (lo que escribe Excel en español).
function flexDate(value) {
  let s = String(value ?? '').trim();
  if (!s) return null;
  // Excel guarda las fechas como días desde 1900: 46000 ≈ año 2025.
  if (/^\d{5}$/.test(s) && Number(s) > 20000 && Number(s) < 80000) s = new Date(Date.UTC(1899, 11, 30) + Number(s) * 86400000).toISOString().slice(0, 10);
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  const dmy = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(s);
  const out = iso ? s : dmy ? `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}` : null;
  if (!out || !isValidIsoDate(out)) return undefined;
  return out;
}

function loadWorker(ctx, id) {
  const worker = ctx.db.prepare('SELECT * FROM workers WHERE id = ? AND org_id = ?').get(id, ctx.user.org_id);
  if (!worker) throw new HttpError(404, 'El trabajador no existe.');
  return worker;
}

// Planilla de Excel: la fila de títulos es la primera que trae «RUT»; cada fila queda como { título en minúsculas: valor }.
const headKey = (v) => String(v ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
function xlsxToObjects(buf) {
  let rows;
  try { rows = readXlsx(buf); } catch (err) { throw new HttpError(400, err.message || 'No se pudo leer la planilla.'); }
  const at = rows.slice(0, 15).findIndex((r) => r.some((c) => ['rut', 'r.u.t.', 'rut trabajador', 'run'].includes(headKey(c))));
  if (at < 0) throw new HttpError(400, 'La planilla debe tener una fila de títulos con una columna «RUT».');
  const keys = rows[at].map((c) => { const k = headKey(c); return ['r.u.t.', 'rut trabajador', 'run'].includes(k) ? 'rut' : k; });
  return rows.slice(at + 1)
    .map((r, i) => ({ ...Object.fromEntries(keys.map((k, c) => [k, String(r[c] ?? '').trim()]).filter(([k]) => k)), __line: at + i + 2 }))
    .filter((r) => Object.entries(r).some(([k, v]) => k !== '__line' && k !== 'n°' && k !== 'n' && v));
}

function readImportRows(ctx) {
  const rows = ctx.body.data_url
    ? xlsxToObjects(decodeDataUrl(ctx.body.data_url, [XLSX_MIME], 'La planilla', 4 * 1024 * 1024).buf)
    : csvToObjects(str(ctx.body.csv, 'El archivo CSV', { max: 2_000_000 }));
  if (rows.length === 0) throw new HttpError(400, 'El archivo no tiene filas.');
  if (rows.length > MAX_IMPORT_ROWS) throw new HttpError(400, `Máximo ${MAX_IMPORT_ROWS} filas por carga.`);
  return rows;
}

// Cupo de trabajadores activos que permite el plan (null = sin límite).
function workerRoom(ctx) {
  const cap = ctx.db.prepare('SELECT max_workers FROM organizations WHERE id = ?').get(ctx.user.org_id)?.max_workers;
  if (!cap) return null;
  return cap - ctx.db.prepare('SELECT COUNT(*) AS n FROM workers WHERE org_id = ? AND active = 1').get(ctx.user.org_id).n;
}

export default function register(router) {
  // Quien hace charlas, AST, checklist o permisos en terreno necesita la lista para elegir a su cuadrilla, aunque no
  // administre personas: recibe solo nombre, cargo, obra y el semáforo de documentos (sin RUT ni detalle de documentos).
  const FIELD = ['charlas.write', 'permits.request', 'inspections.write'];
  router.add('GET', '/api/workers', {}, (ctx) => {
    const full = can(ctx.user, 'people.read');
    if (!full && !FIELD.some((p) => can(ctx.user, p))) throw new HttpError(403, 'No tienes permiso para esto.');
    const siteId = ctx.query.site || null;
    const workers = listWorkers(ctx.db, ctx.user.org_id, {
      today: ctx.today, scope: scopeClause(ctx, 'w.site_id'), siteId, q: ctx.query.q || null,
      onlyAlerts: ctx.query.alerts === '1', includeInactive: ctx.query.inactive === '1',
    });
    if (!full) return { workers: workers.filter((w) => w.active).map(({ id, full_name, job_title, site_id, site_name, active, worst }) => ({ id, full_name, job_title, site_id, site_name, active, worst })), doc_types: [] };
    return { workers, doc_types: requiredDocTypes(ctx.db, ctx.user.org_id).map((t) => ({ id: t.id, name: t.name })), size_kinds: WORKER_SIZES };
  });

  router.add('POST', '/api/workers/import', { perm: 'people.write' }, (ctx) => {
    const rows = readImportRows(ctx);
    let room = workerRoom(ctx);
    const sites = new Map(ctx.db.prepare('SELECT id, name FROM sites WHERE org_id = ?').all(ctx.user.org_id).map((s) => [s.name.toLowerCase(), s.id]));
    const result = { created: 0, skipped: 0, errors: [] };
    tx(ctx.db, () => {
      rows.forEach((r, i) => {
        const line = r.__line ?? i + 2;
        const rut = normalizeRut(r.rut);
        const name = (r.nombre || r['nombre completo'] || `${r.nombres ?? ''} ${r.apellido ?? r.apellidos ?? ''}`).replace(/\s+/g, ' ').trim();
        if (!rut || !isValidRut(rut)) return result.errors.push({ row: line, message: `RUT inválido: "${r.rut ?? ''}"` });
        if (!name) return result.errors.push({ row: line, message: 'Falta el nombre.' });
        const siteId = r.obra ? sites.get(r.obra.toLowerCase()) : null;
        if (r.obra && !siteId) return result.errors.push({ row: line, message: `La obra "${r.obra}" no existe.` });
        const exists = ctx.db.prepare('SELECT 1 FROM workers WHERE org_id = ? AND rut = ?').get(ctx.user.org_id, rut);
        if (exists) { result.skipped += 1; return undefined; }
        if (room !== null && room <= 0) return result.errors.push({ row: line, message: 'Se alcanzó el máximo de trabajadores de tu plan.' });
        if (room !== null) room -= 1;
        ctx.db.prepare('INSERT INTO workers (id, org_id, rut, full_name, job_title, site_id) VALUES (?,?,?,?,?,?)')
          .run(randomUUID(), ctx.user.org_id, rut, name.slice(0, 200), (r.cargo || '').slice(0, 200) || null, siteId);
        result.created += 1;
        return undefined;
      });
    });
    return result;
  });

  // Planilla para cargar a la gente: trae a los usuarios de la empresa que aún no están en Personas; solo falta escribir el RUT.
  router.add('GET', '/api/workers/import/template', { perm: 'people.write' }, (ctx) => {
    const have = new Set(ctx.db.prepare('SELECT full_name FROM workers WHERE org_id = ?').all(ctx.user.org_id).map((w) => headKey(w.full_name)));
    const users = ctx.db.prepare(`SELECT u.full_name, j.name AS cargo FROM users u LEFT JOIN job_profiles j ON j.id = u.cargo_id
      WHERE u.org_id = ? AND u.active = 1 ORDER BY u.full_name`).all(ctx.user.org_id).filter((u) => !have.has(headKey(u.full_name)));
    const sheet = { name: 'Personas', header: ['RUT', 'Nombre', 'Cargo', 'Obra'], rows: users.map((u) => ['', u.full_name, u.cargo ?? '', '']) };
    return new Reply(200, toXlsx([sheet]), { 'Content-Type': XLSX_MIME, 'Content-Disposition': 'attachment; filename="Personas para cargar.xlsx"', 'Cache-Control': 'no-store' });
  });

  router.add('POST', '/api/workers/documents/import', { perm: 'people.write' }, (ctx) => {
    const rows = readImportRows(ctx);
    const types = new Map(ctx.db.prepare('SELECT id, name, expires FROM document_types WHERE org_id = ?').all(ctx.user.org_id).map((t) => [t.name.toLowerCase(), t]));
    const result = { created: 0, errors: [] };
    tx(ctx.db, () => {
      rows.forEach((r, i) => {
        const line = r.__line ?? i + 2;
        const rut = normalizeRut(r.rut);
        const worker = rut && ctx.db.prepare('SELECT id FROM workers WHERE org_id = ? AND rut = ?').get(ctx.user.org_id, rut);
        const type = types.get((r.tipo || '').toLowerCase());
        const expires = flexDate(r.vence);
        const issued = flexDate(r.emite);
        if (!worker) return result.errors.push({ row: line, message: `No existe un trabajador con RUT "${r.rut ?? ''}".` });
        if (!type) return result.errors.push({ row: line, message: `El tipo "${r.tipo ?? ''}" no existe.` });
        if (expires === undefined || issued === undefined) return result.errors.push({ row: line, message: 'Fecha inválida.' });
        if (type.expires && !expires) return result.errors.push({ row: line, message: 'Falta la fecha de vencimiento.' });
        ctx.db.prepare('UPDATE worker_documents SET superseded = 1 WHERE worker_id = ? AND type_id = ? AND superseded = 0').run(worker.id, type.id);
        ctx.db.prepare('INSERT INTO worker_documents (id, org_id, worker_id, type_id, issued_on, expires_on, uploaded_by) VALUES (?,?,?,?,?,?,?)')
          .run(randomUUID(), ctx.user.org_id, worker.id, type.id, issued, expires, ctx.user.id);
        result.created += 1;
        return undefined;
      });
    });
    return result;
  });

  router.add('POST', '/api/workers', { perm: 'people.write' }, (ctx) => {
    const rut = normalizeRut(ctx.body.rut);
    if (!rut || !isValidRut(rut)) throw new HttpError(400, 'El RUT no es válido. Revisa el dígito verificador.');
    const name = str(ctx.body.full_name, 'El nombre', { max: 200 });
    const jobTitle = str(ctx.body.job_title, 'El cargo', { max: 200, optional: true });
    const siteId = ctx.body.site_id ? requireSite(ctx, uuid(ctx.body.site_id, 'La obra')).id : null;
    if (ctx.db.prepare('SELECT 1 FROM workers WHERE org_id = ? AND rut = ?').get(ctx.user.org_id, rut)) {
      throw new HttpError(409, 'Ya existe un trabajador con ese RUT.');
    }
    const room = workerRoom(ctx);
    if (room !== null && room <= 0) throw new HttpError(409, 'Tu plan llegó a su máximo de trabajadores activos. Desactiva a quienes ya no están o amplía el plan.');
    const id = randomUUID();
    ctx.db.prepare('INSERT INTO workers (id, org_id, rut, full_name, job_title, site_id) VALUES (?,?,?,?,?,?)').run(id, ctx.user.org_id, rut, name, jobTitle, siteId);
    return new Reply(201, { id, rut, rut_fmt: formatRut(rut) });
  });

  // Perfil completo del trabajador: datos, estado del día, documentos, EPP firmado, charlas y AST, permisos, accidentes, ausencias y alertas.
  router.add('GET', '/api/workers/:id/profile', { perm: 'people.read' }, (ctx) => {
    const p = workerProfile(ctx.db, ctx.user.org_id, ctx.params.id, { today: ctx.today, scope: scopeClause(ctx, 'w.site_id') });
    if (!p) throw new HttpError(404, 'El trabajador no existe.');
    return { ...p, motivos: EPP_MOTIVOS };
  });

  // Datos de emergencia del trabajador (contactos, grupo sanguíneo, alergias, previsión y centro de derivación).
  router.add('PUT', '/api/workers/:id/health', { perm: 'people.write' }, (ctx) => {
    const worker = loadWorker(ctx, ctx.params.id);
    const b = ctx.body ?? {};
    const contacts = (Array.isArray(b.contacts) ? b.contacts : []).slice(0, 3)
      .map((c) => ({ name: str(c?.name, 'El nombre del contacto', { max: 80, optional: true }) ?? '', phone: str(c?.phone, 'El teléfono del contacto', { max: 30, optional: true }) ?? '', relation: str(c?.relation, 'El parentesco', { max: 40, optional: true }) ?? '' }))
      .filter((c) => c.name || c.phone);
    for (const c of contacts) {
      if (!c.phone || c.phone.replace(/\D/g, '').length < 8) throw new HttpError(400, `Revisa el teléfono de ${c.name || 'el contacto'}.`);
      if (!c.name) throw new HttpError(400, 'Falta el nombre de un contacto de emergencia.');
    }
    const blood = b.blood_type ? String(b.blood_type).toUpperCase().replace('NO SABE', 'No sabe') : null;
    if (blood && !BLOOD_TYPES.includes(blood)) throw new HttpError(400, 'Grupo sanguíneo no válido.');
    const system = b.health_system ? String(b.health_system).toLowerCase() : null;
    if (system && !HEALTH_SYSTEMS[system]) throw new HttpError(400, 'Previsión de salud no válida.');
    const opt = (v, label, max) => str(v, label, { max, optional: true }) ?? null;
    ctx.db.prepare('UPDATE workers SET emergency_contacts = ?, blood_type = ?, allergies = ?, health_system = ?, isapre = ?, medical_notes = ?, emergency_center = ? WHERE id = ?')
      .run(JSON.stringify(contacts), blood, opt(b.allergies, 'Las alergias', 300), system, system === 'isapre' ? opt(b.isapre, 'La Isapre', 60) : null, opt(b.medical_notes, 'Las notas de salud', 500), opt(b.emergency_center, 'El centro de derivación', 160), worker.id);
    return workerHealth(ctx.db.prepare('SELECT * FROM workers WHERE id = ?').get(worker.id));
  });

  // Trazabilidad de EPP: todas las entregas firmadas, buscando por técnico, elemento, obra y fechas.
  router.add('GET', '/api/epp/trace', { perm: 'people.read' }, (ctx) => {
    const q = ctx.query;
    const day = (v) => (v && isValidIsoDate(v) ? v : null);
    return eppTrace(ctx.db, ctx.user.org_id, { q: String(q.q ?? '').slice(0, 80), item: q.item || null, site: q.site || null, from: day(q.from), to: day(q.to), scope: scopeClause(ctx, 'w.site_id') });
  });

  router.add('GET', '/api/workers/:id', { perm: 'people.read' }, (ctx) => {
    const found = listWorkers(ctx.db, ctx.user.org_id, { today: ctx.today, scope: scopeClause(ctx, 'w.site_id'), includeInactive: true }).find((w) => w.id === ctx.params.id);
    if (!found) throw new HttpError(404, 'El trabajador no existe.');
    const history = ctx.db
      .prepare(`SELECT d.id, d.type_id, t.name AS type_name, d.issued_on, d.expires_on, d.file_id, d.superseded, d.created_at, d.signed, d.note
                FROM worker_documents d JOIN document_types t ON t.id = d.type_id
                WHERE d.worker_id = ? ORDER BY d.created_at DESC`)
      .all(found.id)
      .map((d) => ({ ...d, url: d.file_id ? `/api/files/${d.file_id}` : null }));
    const epp = ctx.db
      .prepare(`SELECT e.id, i.name AS item_name, e.quantity, e.delivered_on, u.full_name AS delivered_by_name, e.lat, e.lon, e.gps_accuracy, e.gps_at
                FROM epp_deliveries e JOIN epp_items i ON i.id = e.item_id LEFT JOIN users u ON u.id = e.delivered_by
                WHERE e.worker_id = ? ORDER BY e.delivered_on DESC, e.created_at DESC LIMIT 50`)
      .all(found.id);
    const charlas = ctx.db
      .prepare(`SELECT c.id, c.kind, c.topic, c.performed_at FROM charla_attendees a JOIN charlas c ON c.id = a.charla_id
                WHERE a.worker_id = ? ORDER BY c.performed_at DESC LIMIT 10`)
      .all(found.id);
    return { ...found, history, epp, charlas };
  });

  router.add('PATCH', '/api/workers/:id', { perm: 'people.write' }, (ctx) => {
    const worker = loadWorker(ctx, ctx.params.id);
    const b = ctx.body;
    const name = b.full_name !== undefined ? str(b.full_name, 'El nombre', { max: 200 }) : worker.full_name;
    const jobTitle = b.job_title !== undefined ? str(b.job_title, 'El cargo', { max: 200, optional: true }) : worker.job_title;
    const siteId = b.site_id !== undefined ? (b.site_id ? requireSite(ctx, uuid(b.site_id, 'La obra')).id : null) : worker.site_id;
    const active = b.active !== undefined ? (bool(b.active, 'El estado') ? 1 : 0) : worker.active;
    ctx.db.prepare('UPDATE workers SET full_name = ?, job_title = ?, site_id = ?, active = ? WHERE id = ?').run(name, jobTitle, siteId, active, worker.id);
    return { id: worker.id };
  });

  router.add('POST', '/api/workers/:id/documents', { perm: 'people.write' }, (ctx) => {
    const worker = loadWorker(ctx, ctx.params.id);
    // Tipo existente, o uno nuevo (p. ej. "IRL", "Reglamento interno") que se crea opcional para la empresa.
    let type;
    if (ctx.body.type_id) type = ctx.db.prepare('SELECT * FROM document_types WHERE id = ? AND org_id = ?').get(uuid(ctx.body.type_id, 'El tipo de documento'), ctx.user.org_id);
    else if (ctx.body.new_type) {
      const name = str(ctx.body.new_type, 'El nombre del documento', { max: 120 });
      type = ctx.db.prepare('SELECT * FROM document_types WHERE org_id = ? AND lower(name) = lower(?)').get(ctx.user.org_id, name);
      if (type?.archived) ctx.db.prepare('UPDATE document_types SET archived = 0 WHERE id = ?').run(type.id);
      if (!type) {
        const tid = randomUUID();
        ctx.db.prepare('INSERT INTO document_types (id, org_id, name, expires, required, warn_days) VALUES (?,?,?,?,0,30)').run(tid, ctx.user.org_id, name, ctx.body.expires_on ? 1 : 0);
        type = ctx.db.prepare('SELECT * FROM document_types WHERE id = ?').get(tid);
      }
    }
    if (!type) throw new HttpError(400, 'El tipo de documento no existe.');
    const issued = isoDate(ctx.body.issued_on, 'La fecha de emisión', { optional: true });
    const expires = isoDate(ctx.body.expires_on, 'La fecha de vencimiento', { optional: true });
    if (type.expires && !expires) throw new HttpError(400, 'Indica la fecha de vencimiento (vigencia).');
    if (issued && expires && expires < issued) throw new HttpError(400, 'La vigencia no puede terminar antes de la fecha del documento.');
    // Archivo: un PDF, una imagen, o varias fotos de las páginas firmadas que se juntan en un solo PDF.
    let file = ctx.body.file ? decodeDataUrl(ctx.body.file, DOCUMENT_TYPES, 'El archivo') : null;
    if (!file && Array.isArray(ctx.body.pages) && ctx.body.pages.length) {
      if (ctx.body.pages.length > 40) throw new HttpError(400, 'Máximo 40 páginas por documento.');
      const jpgs = ctx.body.pages.map((p, i) => decodeDataUrl(p, ['image/jpeg'], `La página ${i + 1}`).buf);
      let buf;
      try { buf = jpegsToPdf(jpgs, { title: `${type.name} - ${worker.full_name}` }); } catch { throw new HttpError(400, 'Una de las fotos no se pudo leer. Vuelve a tomarla.'); }
      file = { buf, mime: 'application/pdf', ext: 'pdf' };
    }
    const signed = ctx.body.signed === true ? 1 : 0;
    const note = str(ctx.body.note, 'La nota', { max: 300, optional: true });

    const id = randomUUID();
    tx(ctx.db, () => {
      const fileId = file ? storeUpload(ctx.db, ctx.dataDir, { orgId: ctx.user.org_id, userId: ctx.user.id }, file, type.name) : null;
      ctx.db.prepare('UPDATE worker_documents SET superseded = 1 WHERE worker_id = ? AND type_id = ? AND superseded = 0').run(worker.id, type.id);
      ctx.db.prepare('INSERT INTO worker_documents (id, org_id, worker_id, type_id, issued_on, expires_on, file_id, uploaded_by, signed, note) VALUES (?,?,?,?,?,?,?,?,?,?)')
        .run(id, ctx.user.org_id, worker.id, type.id, issued, expires, fileId, ctx.user.id, signed, note);
    });
    return new Reply(201, { id, type_id: type.id });
  });

  // Abrir un documento del trabajador como PDF (los subidos como foto JPEG se convierten al vuelo).
  router.add('GET', '/api/worker-documents/:id/pdf', { perm: 'people.read' }, async (ctx) => {
    const scope = scopeClause(ctx, 'w.site_id');
    const d = ctx.db.prepare(`SELECT d.id, d.file_id, t.name AS type_name, w.full_name FROM worker_documents d JOIN workers w ON w.id = d.worker_id JOIN document_types t ON t.id = d.type_id
      WHERE d.id = ? AND d.org_id = ?${scope.sql}`).get(ctx.params.id, ctx.user.org_id, ...scope.params);
    if (!d?.file_id) throw new HttpError(404, 'El documento no tiene archivo.');
    const file = ctx.db.prepare('SELECT * FROM files WHERE id = ? AND org_id = ?').get(d.file_id, ctx.user.org_id);
    if (!file) throw new HttpError(404, 'El archivo no existe.');
    let body;
    try { body = await loadStored(ctx.dataDir, file, ctx.db); } catch { throw new HttpError(404, 'El archivo no está disponible.'); }
    let mime = file.mime;
    if (mime === 'image/jpeg') { body = jpegsToPdf([body], { title: `${d.type_name} - ${d.full_name}` }); mime = 'application/pdf'; }
    const name = `${d.type_name} - ${d.full_name}`.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w .-]/g, '').slice(0, 100) || 'documento';
    return new Reply(200, body, {
      'Content-Type': mime,
      'Content-Disposition': `inline; filename="${name}.${mime === 'application/pdf' ? 'pdf' : file.ext}"`,
      'Cache-Control': 'private, max-age=600',
      'Content-Security-Policy': "frame-ancestors 'none'",
    });
  });

  router.add('POST', '/api/workers/:id/epp', { perm: 'epp.deliver' }, (ctx) => {
    const worker = loadWorker(ctx, ctx.params.id);
    const item = ctx.db.prepare('SELECT id, name, size_kind FROM epp_items WHERE id = ? AND org_id = ?').get(uuid(ctx.body.item_id, 'El elemento de EPP'), ctx.user.org_id);
    if (!item) throw new HttpError(400, 'El elemento de EPP no existe.');
    const quantity = int(ctx.body.quantity ?? 1, 'La cantidad', { min: 1, max: 100 });
    const deliveredOn = isoDate(ctx.body.delivered_on ?? ctx.today, 'La fecha de entrega');
    if (!ctx.body.signature) throw new HttpError(400, 'Falta la firma del trabajador.');
    const signature = checkSignature(ctx.body.signature);
    const gps = readGps(ctx.body, ctx.now());
    // Talla: la indicada o, si no, la registrada en la ficha del trabajador para ese tipo de artículo.
    const kind = item.size_kind || guessSizeKind(item.name);
    const fromFicha = kind !== 'unica' ? workerSizes(ctx.db.prepare('SELECT sizes_json FROM workers WHERE id = ?').get(worker.id))[kind] ?? null : null;
    const talla = str(ctx.body.talla, 'La talla', { max: 20, optional: true }) ?? fromFicha;
    const motivo = ctx.body.motivo ? (EPP_MOTIVOS.includes(ctx.body.motivo) ? ctx.body.motivo : str(ctx.body.motivo, 'El motivo', { max: 80 })) : 'Entrega inicial';
    const id = randomUUID();
    ctx.db.prepare('INSERT INTO epp_deliveries (id, org_id, worker_id, item_id, quantity, delivered_on, delivered_by, signature_png, lat, lon, gps_accuracy, gps_at, talla, motivo) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(id, ctx.user.org_id, worker.id, item.id, quantity, deliveredOn, ctx.user.id, signature, gps.lat, gps.lon, gps.accuracy, gps.at, talla, motivo);
    return new Reply(201, { id });
  });
}

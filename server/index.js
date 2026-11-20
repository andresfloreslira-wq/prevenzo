import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from './db.js';
import { createApp } from './app.js';
import { runAll } from './lib/notify.js';
import { checkCapacityAlert, recordCapacity } from './lib/capacity.js';
import { runArchive } from './lib/archive.js';
import { runBilling } from './lib/billing.js';
import { agendaReminders, autoSendReports } from './routes/advisor.js';
import { welcomeReminders } from './lib/coupons.js';
import { purgeTrash } from './lib/trash.js';
import { trialCycle } from './lib/trial.js';
import { emergencyReminders } from './lib/emergency.js';
import { alertEscalations } from './lib/alerts.js';
import { dailyFieldChecks } from './lib/ast.js';
import fs from 'node:fs';
import { bootstrapFromEnv } from './lib/platform.js';
import { DEMO_USERS, addDemoExtras, seedDemo } from './seed.js';
import { generatePassword } from './lib/security.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = path.resolve(process.env.HSEQ_DATA ?? path.join(root, 'data'));
const port = Number(process.env.PORT ?? 3000);
// Por defecto solo escucha en este equipo. Para abrirlo desde el celular en la misma red: HOST=0.0.0.0
const host = process.env.HOST ?? '127.0.0.1';

const db = openDb(path.join(dataDir, 'hseq.db'));
// Primera puesta en marcha en el servidor: crea la cuenta de administración de la plataforma.
const credFile = bootstrapFromEnv(db, dataDir);
if (credFile) process.stdout.write(`Cuenta de administración creada. La contraseña está en: ${credFile}\n`);

// Opcional: empresa de demostración para mostrar el sistema a clientes (HSEQ_SEED_DEMO=1, una sola vez).
if (process.env.HSEQ_SEED_DEMO === '1' && !db.prepare("SELECT 1 FROM organizations WHERE rut = '76123456-7'").get()) {
  const password = generatePassword();
  seedDemo(db, { password, dataDir });
  fs.writeFileSync(path.join(dataDir, 'credenciales-demo.txt'), `Empresa de demostración (todos con la misma contraseña)\nContraseña: ${password}\n\n${DEMO_USERS.map(([e, n, r]) => `${e}  ${r}  ${n}`).join('\n')}\n`, { mode: 0o600 });
  process.stdout.write('Empresa de demostración cargada.\n');
} else if (process.env.HSEQ_SEED_DEMO === '1' && addDemoExtras(db)) {
  process.stdout.write('Datos de ejemplo de accidentes, IPER y permisos agregados a la empresa de demostración.\n');
}

const server = createApp({ db, dataDir, webDir: path.join(root, 'web') });

// Avisos automáticos: se revisan al partir y luego cada 15 minutos.
const NOTIFY_EVERY_MS = 15 * 60 * 1000;
async function notifyCycle() {
  try {
    const r = await runAll(db);
    if (r.created || r.sent || r.failed) process.stdout.write(`Avisos: ${r.created} nuevos, ${r.sent} enviados, ${r.failed} con error.\n`);
  } catch (err) {
    console.error('Error al generar avisos:', err);
  }
  // Capacidad: foto del uso (máx. una vez por hora) y aviso si hay que planificar o migrar.
  try {
    recordCapacity(db, dataDir);
    checkCapacityAlert(db, dataDir);
  } catch (err) {
    console.error('Error al medir la capacidad:', err);
  }
  // Plan Asesor: recordatorios de la agenda e informe mensual automático a cada cliente.
  try {
    const today = new Date(Date.now() - 3 * 3600000).toISOString().slice(0, 10);
    const r = agendaReminders(db, today) + autoSendReports(db, today);
    if (r) process.stdout.write(`Asesores: ${r} recordatorio(s) o informe(s) enviados.\n`);
  } catch (err) {
    console.error('Error en tareas de asesores:', err);
  }
  // Códigos de bienvenida sin usar: recordatorio por correo en los días configurados (con baja en un clic).
  try {
    const n = welcomeReminders(db, new Date(Date.now() - 3 * 3600000).toISOString().slice(0, 10));
    if (n) process.stdout.write(`Códigos: ${n} recordatorio(s) enviados.\n`);
  } catch (err) {
    console.error('Error en recordatorios de códigos:', err);
  }
  // Pruebas gratis: correos (día 3, por terminar, terminó) y paso a solo lectura, suspensión y eliminación.
  try {
    const t = trialCycle(db, new Date(Date.now() - 3 * 3600000).toISOString().slice(0, 10));
    if (t.mails || t.expired || t.suspended || t.deleted) process.stdout.write(`Pruebas: ${t.mails} correo(s), ${t.expired} vencida(s), ${t.suspended} suspendida(s), ${t.deleted} eliminada(s).\n`);
  } catch (err) {
    console.error('Error en el ciclo de pruebas:', err);
  }
  // Plan de emergencia: extintores por vencer, simulacro anual y revisión anual del plan.
  try {
    const e = emergencyReminders(db, new Date(Date.now() - 3 * 3600000).toISOString().slice(0, 10));
    if (e.length) process.stdout.write(`Emergencias: ${e.length} aviso(s).\n`);
  } catch (err) {
    console.error('Error en avisos de emergencia:', err);
  }
  // Charlas de 5 minutos y AST obligatorias: avisos después de la hora de corte de cada obra (una vez por día).
  try {
    const f = dailyFieldChecks(db, new Date());
    if (f.alerts) process.stdout.write(`Control diario: ${f.alerts} aviso(s) de charla o AST faltante.\n`);
  } catch (err) {
    console.error('Error en el control diario de charlas y AST:', err);
  }
  // Papelera: lo eliminado hace más de 30 días se borra definitivamente (con sus archivos).
  try {
    const p = purgeTrash(db, { dataDir });
    if (p.purged) process.stdout.write(`Papelera: ${p.purged} registro(s) borrados definitivamente.\n`);
  } catch (err) {
    console.error('Error al vaciar la papelera:', err);
  }
  // Cobros automáticos con Flow (una vez al día).
  try {
    const b = await runBilling(db);
    if (b.created || b.reminders || b.changed) process.stdout.write(`Cobros: ${b.created} emitidos, ${b.reminders} recordatorios, ${b.changed} cambios de estado.\n`);
    for (const e of b.errors ?? []) console.error('Cobro:', e);
  } catch (err) {
    console.error('Error en los cobros:', err);
  }
  // Repositorio externo: copia lo nuevo, libera lo antiguo y respalda la base de madrugada.
  try {
    const a = await runArchive(db, dataDir);
    if (a.uploaded || a.freed || a.backup) process.stdout.write(`Repositorio: ${a.uploaded ?? 0} copiados, ${a.freed ?? 0} liberados${a.backup?.key ? ', base respaldada' : ''}${a.backup?.error ? `, error en respaldo: ${a.backup.error}` : ''}.\n`);
  } catch (err) {
    console.error('Error en el repositorio:', err);
  }
}
setTimeout(notifyCycle, 5000).unref();
setInterval(notifyCycle, NOTIFY_EVERY_MS).unref();

// Botón de emergencia: cada 15 s se envían los niveles siguientes de las alertas que nadie confirmó.
let escalating = false;
setInterval(async () => {
  if (escalating) return;
  escalating = true;
  try {
    const r = await alertEscalations(db, new Date());
    if (r.steps) process.stdout.write(`Alertas: ${r.steps} nivel(es) escalado(s).\n`);
  } catch (err) {
    console.error('Error al escalar alertas:', err);
  } finally {
    escalating = false;
  }
}, 15000).unref();

server.listen(port, host, () => {
  const users = db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
  process.stdout.write(`Prevenzo en http://${host === '0.0.0.0' ? 'localhost' : host}:${port}\n`);
  if (users === 0) process.stdout.write('Aún no hay usuarios. Ejecuta "npm run seed" (datos de ejemplo) o "npm run init-org" (empezar de cero).\n');
});

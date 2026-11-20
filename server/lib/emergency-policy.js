// Emergencias con la cuenta bloqueada (prueba terminada o pagos pendientes): por defecto el botón de pánico
// sigue funcionando; la administración de la plataforma puede desactivarlo por empresa.
import { getSetting, setSetting } from './plans.js';

const KEY = 'emergency_blocked_off';
const offList = (db) => { try { return JSON.parse(getSetting(db, KEY)?.value ?? '[]'); } catch { return []; } };

export const accountBlocked = (org) => ['vencida', 'suspendida'].includes(org?.trial_status) || ['solo_lectura', 'suspendido'].includes(org?.billing_status);
export const emergencyWhenBlocked = (db, orgId) => !offList(db).includes(orgId);
export function setEmergencyWhenBlocked(db, orgId, enabled) {
  const s = new Set(offList(db));
  if (enabled) s.delete(orgId); else s.add(orgId);
  setSetting(db, KEY, JSON.stringify([...s]));
  return emergencyWhenBlocked(db, orgId);
}
// ¿Puede esta empresa reportar emergencias ahora?
export function emergencyOpen(db, orgId) {
  const org = db.prepare('SELECT trial_status, billing_status FROM organizations WHERE id = ?').get(orgId);
  return !accountBlocked(org) || emergencyWhenBlocked(db, orgId);
}
export const BLOCKED_MSG = 'La cuenta de tu empresa está bloqueada y el botón de emergencia fue desactivado. Llama directamente al 131 (SAMU), 132 (Bomberos) o 133 (Carabineros).';

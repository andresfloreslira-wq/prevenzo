// Notificaciones push en este dispositivo: llegan aunque el celular esté bloqueado.
import { api } from './api.js';

export const isIos = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const isStandalone = () => window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true;

// En iPhone/iPad solo funcionan con la app instalada en la pantalla de inicio (iOS 16.4 o superior).
export function pushSupported() {
  if (!window.isSecureContext || !('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return false;
  if (isIos() && !isStandalone()) return false;
  return true;
}

function keyBytes(b64) {
  const s = (b64 + '='.repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
}

async function registration() {
  const reg = await Promise.race([
    navigator.serviceWorker.ready,
    new Promise((_, reject) => setTimeout(() => reject(new Error('La app aún se está instalando. Recarga la página e inténtalo de nuevo.')), 10000)),
  ]);
  return reg;
}

async function currentSubscription() {
  const reg = await navigator.serviceWorker.getRegistration();
  return reg ? reg.pushManager.getSubscription() : null;
}

// 'unsupported' | 'denied' | 'off' | 'on'
export async function pushStatus() {
  if (!pushSupported()) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  if (Notification.permission !== 'granted') return 'off';
  try { return (await currentSubscription()) ? 'on' : 'off'; } catch { return 'off'; }
}

export async function enablePush() {
  if (!pushSupported()) throw new Error(isIos() ? 'En iPhone primero agrega Prevenzo a la pantalla de inicio y ábrelo desde ese ícono.' : 'Este navegador no permite notificaciones push.');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error(perm === 'denied' ? 'Las notificaciones están bloqueadas. Actívalas en los ajustes del navegador para este sitio.' : 'No se dio permiso para mostrar notificaciones.');
  const { publicKey } = await api.get('/api/push/key');
  const reg = await registration();
  const appKey = keyBytes(publicKey);
  let sub = await reg.pushManager.getSubscription();
  // Si la suscripción se hizo con otra clave del servidor, se rehace.
  if (sub?.options?.applicationServerKey) {
    const old = new Uint8Array(sub.options.applicationServerKey);
    if (old.length !== appKey.length || old.some((b, i) => b !== appKey[i])) { await sub.unsubscribe().catch(() => {}); sub = null; }
  }
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: appKey });
  const json = sub.toJSON();
  return api.post('/api/push/subscribe', { endpoint: json.endpoint, keys: json.keys });
}

export async function disablePush() {
  const sub = await currentSubscription().catch(() => null);
  if (!sub) return { ok: true };
  const endpoint = sub.endpoint;
  await sub.unsubscribe().catch(() => {});
  return api.post('/api/push/unsubscribe', { endpoint }).catch(() => ({ ok: true }));
}

export function pushHelpText() {
  if (isIos() && !isStandalone()) {
    return 'En iPhone las alertas solo llegan si Prevenzo está instalado: toca Compartir (el cuadrado con la flecha) → "Agregar a pantalla de inicio". Luego abre Prevenzo desde ese ícono, entra a Configuración → Mi cuenta y toca "Activar". Necesitas iOS 16.4 o superior.';
  }
  if (isIos()) return 'Toca "Activar" y luego "Permitir". Las alertas llegarán aunque el iPhone esté bloqueado. Si no suenan, revisa Ajustes → Notificaciones → Prevenzo y que el modo Concentración no las silencie.';
  if (/Android/i.test(navigator.userAgent)) return 'Toca "Activar" y luego "Permitir". Las alertas llegarán aunque el celular esté bloqueado. Para mejores resultados instala la app (menú ⋮ → "Instalar app" o "Agregar a pantalla principal") y no restrinjas la batería de Chrome.';
  return 'Haz clic en "Activar" y luego en "Permitir" cuando el navegador lo pregunte. Las alertas aparecerán aunque la pestaña esté cerrada mientras el navegador siga abierto.';
}

export const deniedHelpText = () => (isIos()
  ? 'Las notificaciones están bloqueadas: ve a Ajustes → Notificaciones → Prevenzo y activa "Permitir notificaciones".'
  : 'Las notificaciones están bloqueadas para este sitio: toca el candado junto a la dirección → Permisos → Notificaciones → Permitir, y vuelve a intentarlo.');

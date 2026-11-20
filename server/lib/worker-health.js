// Datos de emergencia del trabajador (datos sensibles de salud): normalización y línea para avisos.
export const BLOOD_TYPES = ['O+', 'O-', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'No sabe'];
export const HEALTH_SYSTEMS = { fonasa: 'FONASA', isapre: 'Isapre', capredena: 'CAPREDENA', dipreca: 'DIPRECA', otra: 'Otra' };

// Datos de emergencia: contactos, grupo sanguíneo, alergias, previsión y a dónde derivar.
export function workerHealth(w) {
  let contacts = [];
  try { contacts = JSON.parse(w.emergency_contacts || '[]'); } catch { contacts = []; }
  const system = w.health_system ?? null;
  const common = system === 'isapre' ? `Clínica o centro en convenio de ${w.isapre || 'su Isapre'}` : system === 'fonasa' ? 'Urgencia de la red pública (SAPU, SAR u hospital)' : system ? `Red de ${HEALTH_SYSTEMS[system] ?? system}` : null;
  return {
    contacts, blood_type: w.blood_type ?? null, allergies: w.allergies ?? null, health_system: system, health_system_label: system ? (HEALTH_SYSTEMS[system] ?? system) : null,
    isapre: w.isapre ?? null, medical_notes: w.medical_notes ?? null, emergency_center: w.emergency_center ?? null,
    derivation: {
      work: 'Accidente del trabajo o de trayecto: siempre al organismo administrador de la empresa (mutual o ISL).',
      common: w.emergency_center || common,
    },
    complete: Boolean(contacts.length && w.blood_type && system),
  };
}

// Una línea corta para avisos de emergencia (solo para la gente de la empresa).
export function healthLine(h) {
  if (!h) return null;
  const c = h.contacts?.[0];
  const parts = [h.blood_type ? `🩸 Sangre ${h.blood_type}` : null, h.allergies ? `⚠️ Alergias: ${h.allergies}` : null,
    h.health_system_label ? `Previsión: ${h.health_system_label}${h.isapre ? ` (${h.isapre})` : ''}` : null,
    c ? `📞 Contacto: ${c.name}${c.relation ? ` (${c.relation})` : ''} ${c.phone}` : null, h.medical_notes ? `Salud: ${h.medical_notes}` : null].filter(Boolean);
  return parts.length ? parts.join(' · ') : null;
}


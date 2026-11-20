// Módulos contratables por empresa. El núcleo (hallazgos, personas, charlas, inspecciones, informes) siempre está.
export const MODULES = {
  mapa: 'Mapa de riesgo',
  accidentes: 'Accidentes e índices',
  avisos: 'Avisos por correo y WhatsApp',
  iper: 'Matriz IPER',
  permisos: 'Permisos de trabajo',
  formatos: 'Formatos propios de la empresa (Word y PDF)',
  sgi: 'Sistema de gestión integrado ISO 9001 · 14001 · 45001',
  karin: 'Ley Karin (prevención del acoso y la violencia)',
  minsal: 'Protocolos MINSAL y organismo administrador',
  ds44: 'DS 44 · Gestión preventiva y Comité Paritario (elecciones online)',
  asesor: 'Panel del asesor (clientes, visitas e informes mensuales)',
};
export const MODULE_KEYS = Object.keys(MODULES);

// organizations.modules: JSON con la lista habilitada; NULL = todos (empresas creadas antes de existir los módulos).
export function orgModules(org) {
  if (!org?.modules) return [...MODULE_KEYS];
  try {
    const list = JSON.parse(org.modules);
    return Array.isArray(list) ? list.filter((m) => MODULE_KEYS.includes(m)) : [...MODULE_KEYS];
  } catch {
    return [...MODULE_KEYS];
  }
}

export const hasModule = (org, key) => orgModules(org).includes(key);

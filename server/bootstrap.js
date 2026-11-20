import { randomUUID } from 'node:crypto';
import { DEFAULT_DUE_DAYS } from './lib/rules.js';

export const DEFAULT_DOC_TYPES = ['Contrato', 'ODI', 'Inducción', 'Examen altura', 'Licencia', 'EPP'];
export const DEFAULT_EPP = ['Casco', 'Lentes de seguridad', 'Guantes', 'Zapatos de seguridad', 'Arnés de seguridad', 'Protector auditivo', 'Chaleco reflectante'];

const item = (n, text, severity = 'grave') => ({ id: `q${n}`, text, severity });
// Condiciones sanitarias y ambientales básicas (DS 594, MINSAL).
export const DS594_TEMPLATE = {
  name: 'Condiciones sanitarias y ambientales (DS 594)',
  items: [
    item(1, 'Agua potable disponible en cantidad suficiente para beber y asearse (art. 12 a 15)'),
    item(2, 'Servicios higiénicos separados por sexo, limpios y en cantidad según dotación (art. 21 a 23)'),
    item(3, 'Duchas y lavamanos operativos cuando la faena lo exige (art. 21)', 'leve'),
    item(4, 'Comedor o lugar para comer limpio, con mesas, sillas y protección del ambiente (art. 28)', 'leve'),
    item(5, 'Guardarropía o casilleros para cambiarse (art. 27)', 'leve'),
    item(6, 'Pisos, pasillos y lugares de trabajo limpios, ordenados y sin riesgo de caída (art. 5 a 8)'),
    item(7, 'Ventilación adecuada y sin acumulación de gases, vapores o polvos (art. 32 y 33)'),
    item(8, 'Iluminación suficiente en el puesto de trabajo (art. 103)'),
    item(9, 'Ruido controlado o con protección auditiva cuando corresponde (art. 70 y siguientes)'),
    item(10, 'Sustancias peligrosas rotuladas, almacenadas y con hoja de datos de seguridad (art. 42)', 'critico'),
    item(11, 'Extintores en cantidad y tipo adecuados, señalizados, accesibles y con mantención vigente (art. 44 a 52)', 'critico'),
    item(12, 'Vías de evacuación y salidas de emergencia despejadas y señalizadas (art. 37)', 'critico'),
    item(13, 'Señalización de riesgos visible y en buen estado (art. 37)', 'leve'),
    item(14, 'Instalaciones eléctricas protegidas y en buen estado (art. 39)', 'critico'),
    item(15, 'Máquinas con protecciones en partes móviles (art. 38)', 'critico'),
    item(16, 'Elementos de protección personal disponibles y en uso (art. 53)'),
    item(17, 'Botiquín de primeros auxilios disponible y abastecido', 'leve'),
    item(18, 'Residuos domésticos e industriales dispuestos en recipientes adecuados (art. 16 a 20)', 'leve'),
  ],
};

export const DEFAULT_TEMPLATES = [
  {
    name: 'Inspección general de obra',
    items: [
      item(1, 'Orden y aseo en el área de trabajo', 'leve'),
      item(2, 'Señalización y demarcación visibles'),
      item(3, 'Vías de evacuación despejadas'),
      item(4, 'Extintores vigentes, señalizados y accesibles'),
      item(5, 'Herramientas eléctricas en buen estado'),
      item(6, 'Excavaciones y aberturas protegidas', 'critico'),
      item(7, 'Trabajo en altura con arnés y línea de vida', 'critico'),
      item(8, 'Uso correcto y completo de EPP'),
      item(9, 'Instalaciones eléctricas protegidas', 'critico'),
      item(10, 'Sustancias peligrosas rotuladas y con hoja de seguridad'),
    ],
  },
  {
    name: 'Inspección de EPP',
    items: [
      item(1, 'Casco en buen estado y con barboquejo'),
      item(2, 'Lentes de seguridad sin daño'),
      item(3, 'Calzado de seguridad adecuado a la tarea'),
      item(4, 'Guantes según el riesgo de la tarea'),
      item(5, 'Protección auditiva donde corresponde'),
      item(6, 'Arnés y cabos de vida con inspección vigente', 'critico'),
    ],
  },
  {
    name: 'Inspección pre-uso de vehículo',
    items: [
      item(1, 'Luces, bocina y alarma de retroceso funcionando'),
      item(2, 'Frenos y neumáticos en buen estado', 'critico'),
      item(3, 'Cinturones de seguridad operativos'),
      item(4, 'Extintor y botiquín a bordo y vigentes'),
      item(5, 'Documentación del vehículo y conductor al día', 'leve'),
    ],
  },
];

// Datos iniciales de una organización nueva: plazos, catálogo de documentos, EPP y plantillas.
export function bootstrapOrg(db, orgId) {
  for (const [level, days] of Object.entries(DEFAULT_DUE_DAYS)) {
    db.prepare('INSERT OR IGNORE INTO severity_policies (org_id, level, due_days) VALUES (?,?,?)').run(orgId, level, days);
  }
  for (const name of DEFAULT_DOC_TYPES) {
    db.prepare('INSERT OR IGNORE INTO document_types (id, org_id, name) VALUES (?,?,?)').run(randomUUID(), orgId, name);
  }
  for (const name of DEFAULT_EPP) {
    db.prepare('INSERT OR IGNORE INTO epp_items (id, org_id, name) VALUES (?,?,?)').run(randomUUID(), orgId, name);
  }
  for (const t of [...DEFAULT_TEMPLATES, DS594_TEMPLATE]) {
    db.prepare('INSERT OR IGNORE INTO templates (id, org_id, name, items_json) VALUES (?,?,?,?)').run(randomUUID(), orgId, t.name, JSON.stringify(t.items));
  }
}

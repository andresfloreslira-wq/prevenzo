// Matriz IPER (identificación de peligros y evaluación de riesgos).
// Método probabilidad × consecuencia con escala 1-2-4 (baja, media, alta / ligeramente dañino, dañino, extremadamente dañino).
// Magnitud del riesgo = P × C: 1-2 tolerable, 4 moderado, 8 importante, 16 intolerable.

export const SCALE = [1, 2, 4];
export const PROBABILITY = { 1: 'Baja', 2: 'Media', 4: 'Alta' };
export const CONSEQUENCE = { 1: 'Ligeramente dañino', 2: 'Dañino', 4: 'Extremadamente dañino' };
export const LEVELS = ['tolerable', 'moderado', 'importante', 'intolerable'];
export const LEVEL_LABEL = { tolerable: 'Tolerable', moderado: 'Moderado', importante: 'Importante', intolerable: 'Intolerable' };
export const LEVEL_ACTION = {
  tolerable: 'Mantener los controles existentes.',
  moderado: 'Reducir el riesgo en un plazo definido.',
  importante: 'No iniciar el trabajo hasta reducir el riesgo; si ya está en curso, corregir a la brevedad.',
  intolerable: 'No iniciar ni continuar el trabajo hasta reducir el riesgo. Si no es posible, prohibirlo.',
};
// Jerarquía de controles, de más a menos eficaz.
export const CONTROL_TYPES = { eliminacion: 'Eliminación', sustitucion: 'Sustitución', ingenieria: 'Ingeniería', administrativo: 'Administrativo', epp: 'EPP' };

export function riskLevel(p, c) {
  if (!SCALE.includes(p) || !SCALE.includes(c)) return null;
  const v = p * c;
  if (v <= 2) return 'tolerable';
  if (v === 4) return 'moderado';
  if (v === 8) return 'importante';
  return 'intolerable';
}

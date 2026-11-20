// RUT chileno: normalizado como "12345678-5" (sin puntos, dígito verificador en mayúscula).

export function computeDv(body) {
  let sum = 0;
  let factor = 2;
  for (let i = body.length - 1; i >= 0; i--) {
    sum += Number(body[i]) * factor;
    factor = factor === 7 ? 2 : factor + 1;
  }
  const dv = 11 - (sum % 11);
  return dv === 11 ? '0' : dv === 10 ? 'K' : String(dv);
}

export function normalizeRut(input) {
  const clean = String(input ?? '').replace(/[.\s]/g, '').toUpperCase();
  const match = /^(\d{1,8})-?([0-9K])$/.exec(clean);
  return match ? `${match[1]}-${match[2]}` : null;
}

export function isValidRut(input) {
  const rut = normalizeRut(input);
  if (!rut) return false;
  const [body, dv] = rut.split('-');
  return computeDv(body) === dv;
}

export function formatRut(normalized) {
  const [body, dv] = normalized.split('-');
  return `${body.replace(/\B(?=(\d{3})+(?!\d))/g, '.')}-${dv}`;
}

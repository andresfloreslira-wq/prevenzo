// Envío por WhatsApp Business (API oficial de Meta, "Cloud API").
// Los mensajes que inicia la empresa deben usar una plantilla aprobada por Meta. La plantilla de avisos
// lleva dos variables en el cuerpo: {{1}} = título del aviso y {{2}} = detalle.

const BASE = () => process.env.HSEQ_WA_BASE ?? 'https://graph.facebook.com/v21.0';

// Teléfono a formato internacional sin "+": 9 1234 5678 → 56912345678.
export function normalizePhone(input) {
  const digits = String(input ?? '').replace(/\D/g, '');
  if (/^9\d{8}$/.test(digits)) return `56${digits}`;
  if (/^569\d{8}$/.test(digits)) return digits;
  if (/^\d{10,15}$/.test(digits)) return digits;
  return null;
}

export class WhatsAppError extends Error {}

export async function sendWhatsApp(cfg, { to, title, body }, { fetchImpl = fetch, timeoutMs = 15000 } = {}) {
  const phone = normalizePhone(to);
  if (!phone) throw new WhatsAppError('El teléfono no es válido.');
  if (!cfg.token || !cfg.phone_id || !cfg.template) throw new WhatsAppError('Falta configurar WhatsApp (token, número y plantilla).');
  const clip = (s, n) => String(s).replace(/\s+/g, ' ').trim().slice(0, n);
  const res = await fetchImpl(`${BASE()}/${encodeURIComponent(cfg.phone_id)}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${cfg.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      to: phone,
      type: 'template',
      template: {
        name: cfg.template,
        language: { code: cfg.lang || 'es' },
        components: [{ type: 'body', parameters: [{ type: 'text', text: clip(title, 200) }, { type: 'text', text: clip(body, 700) }] }],
      },
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new WhatsAppError(`WhatsApp rechazó el envío: ${data?.error?.message ?? res.status}`);
  }
  return { ok: true };
}

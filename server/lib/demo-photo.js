import zlib from 'node:zlib';

// Foto sintética para los datos de demostración: cielo, terreno de faena, una estructura y cinta de peligro.
// No representa un lugar real; solo permite ver cómo se ven las fotos en hallazgos, mapa e informes.

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(zlib.crc32(body) >>> 0);
  return Buffer.concat([length, body, crc]);
}

const rand = (seed) => {
  let s = (seed * 9301 + 49297) % 233280 || 1;
  return () => { s = (s * 9301 + 49297) % 233280; return s / 233280; };
};

export function demoPhoto(seed = 0, severity = 'grave') {
  const w = 480;
  const h = 320;
  const r = rand(seed + 7);
  const stride = w * 3 + 1;
  const raw = Buffer.alloc(stride * h);
  const horizon = Math.round(h * (0.38 + r() * 0.12));
  const ground = [[176, 132, 92], [160, 120, 84], [150, 128, 104], [184, 150, 110]][seed % 4];
  const sx = Math.round(w * (0.15 + r() * 0.35));
  const sw = Math.round(w * (0.22 + r() * 0.2));
  const sTop = Math.round(horizon * (0.25 + r() * 0.35));
  const levels = 3 + Math.floor(r() * 3);
  const stripeY = horizon + Math.round((h - horizon) * (0.35 + r() * 0.3));
  const mark = { x: sx + sw * (0.3 + r() * 0.5), y: sTop + (horizon - sTop) * (0.3 + r() * 0.5), rad: 34 + r() * 18 };
  const markColor = severity === 'critico' ? [220, 30, 30] : severity === 'grave' ? [240, 130, 20] : [40, 120, 200];

  for (let y = 0; y < h; y++) {
    raw[y * stride] = 0;
    for (let x = 0; x < w; x++) {
      let c;
      if (y < horizon) {
        const t = y / horizon;
        c = [Math.round(120 + 90 * t), Math.round(170 + 60 * t), Math.round(220 + 25 * t)];
      } else {
        const n = ((x * 13 + y * 7 + seed * 31) % 17) - 8;
        c = ground.map((v) => Math.max(0, Math.min(255, v + n - (y - horizon) * 0.08)));
      }
      // Estructura metálica tipo andamio.
      if (x >= sx && x <= sx + sw && y >= sTop && y <= horizon + 6) {
        const post = (x - sx) % Math.max(24, Math.round(sw / 4)) < 4;
        const beam = (y - sTop) % Math.round((horizon - sTop) / levels) < 4;
        if (post || beam) c = [70, 78, 84];
      }
      // Cinta de peligro amarilla y negra.
      if (y >= stripeY && y < stripeY + 14 && x > w * 0.05 && x < w * 0.95) c = ((x + y) % 28) < 14 ? [245, 200, 30] : [30, 30, 30];
      // Círculo que marca la desviación.
      const d = Math.hypot(x - mark.x, y - mark.y);
      if (Math.abs(d - mark.rad) < 3) c = markColor;
      const off = y * stride + 1 + x * 3;
      raw[off] = c[0]; raw[off + 1] = c[1]; raw[off + 2] = c[2];
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0)),
  ]);
}

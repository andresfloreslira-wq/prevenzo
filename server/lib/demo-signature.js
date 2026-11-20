import zlib from 'node:zlib';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(zlib.crc32(body) >>> 0);
  return Buffer.concat([length, body, crc]);
}

// Genera un PNG con un garabato que parece una firma. Solo se usa para datos de demostración.
export function demoSignature(seed = 0) {
  const w = 220;
  const h = 70;
  const stride = w * 4 + 1;
  const raw = Buffer.alloc(stride * h);

  const dot = (x, y) => {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const px = x + dx;
        const py = y + dy;
        if (px < 0 || px >= w || py < 0 || py >= h) continue;
        const off = py * stride + 1 + px * 4;
        raw[off] = 20; raw[off + 1] = 30; raw[off + 2] = 60; raw[off + 3] = 255;
      }
    }
  };

  let prev = null;
  for (let x = 12; x < w - 12; x++) {
    const y = Math.round(h / 2 + Math.sin(x / (6 + (seed % 4))) * 14 * Math.sin(x / (28 + (seed % 7))) + Math.cos(x / 5) * 3);
    if (prev !== null) {
      const steps = Math.abs(y - prev);
      for (let s = 0; s <= steps; s++) dot(x, prev + Math.sign(y - prev) * s);
    }
    dot(x, y);
    prev = y;
  }

  const header = Buffer.alloc(13);
  header.writeUInt32BE(w, 0);
  header.writeUInt32BE(h, 4);
  header[8] = 8; // profundidad de bits
  header[9] = 6; // RGBA
  const png = Buffer.concat([PNG_SIGNATURE, chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
  return `data:image/png;base64,${png.toString('base64')}`;
}

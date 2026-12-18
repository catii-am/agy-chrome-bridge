import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const OUT_DIR = path.resolve(__dirname, '../extension/icons');

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0;
    rgba.copy(raw, y * stride + 1, y * width * 4, (y + 1) * width * 4);
  }

  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    chunk('IHDR', ihdr),
    chunk('IDAT', compressed),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function distToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  let t = lenSq === 0 ? 0 : ((px - x1) * dx + (py - y1) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  const projX = x1 + t * dx;
  const projY = y1 + t * dy;
  return Math.hypot(px - projX, py - projY);
}

function renderIcon(size) {
  const buf = Buffer.alloc(size * size * 4);
  const pad = size * 0.08;
  const minC = pad;
  const maxC = size - pad;
  const radius = size * 0.22;
  const stroke = Math.max(1.2, size * 0.095);

  // Normalized A-glyph coordinates
  const topX = size * 0.5;
  const topY = size * 0.22;
  const leftX = size * 0.27;
  const leftY = size * 0.77;
  const rightX = size * 0.73;
  const rightY = size * 0.77;
  const barY = size * 0.60;
  const barL = size * 0.37;
  const barR = size * 0.63;
  const dotX = size * 0.75;
  const dotY = size * 0.27;
  const dotR = size * 0.075;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const px = x + 0.5;
      const py = y + 0.5;

      // Rounded rect SDF
      const cx = Math.max(minC + radius, Math.min(maxC - radius, px));
      const cy = Math.max(minC + radius, Math.min(maxC - radius, py));
      const rectDist = Math.hypot(px - cx, py - cy) - radius;

      const idx = (y * size + x) * 4;
      if (rectDist > 0.7) {
        buf[idx] = 0;
        buf[idx + 1] = 0;
        buf[idx + 2] = 0;
        buf[idx + 3] = 0;
        continue;
      }

      const bgAlpha = Math.max(0, Math.min(1, 0.8 - rectDist));

      // Background dark slate gradient
      const t = py / size;
      let r = Math.round(15 + t * 8);
      let g = Math.round(23 + t * 14);
      let b = Math.round(42 + t * 20);

      // Subtle inner cyan border
      if (rectDist > -Math.max(1.2, size * 0.04)) {
        r = Math.round(r * 0.45 + 56 * 0.55);
        g = Math.round(g * 0.45 + 189 * 0.55);
        b = Math.round(b * 0.45 + 248 * 0.55);
      }

      // Glyph distance (A legs + crossbar)
      const dLeft = distToSegment(px, py, topX, topY, leftX, leftY);
      const dRight = distToSegment(px, py, topX, topY, rightX, rightY);
      const dBar = distToSegment(px, py, barL, barY, barR, barY);
      const glyphDist = Math.min(dLeft, dRight, dBar) - stroke * 0.5;

      if (glyphDist < 0.8) {
        const cov = Math.max(0, Math.min(1, 0.8 - glyphDist));
        const gt = Math.max(0, Math.min(1, (py - topY) / (leftY - topY)));
        const gr = Math.round(56 * (1 - gt) + 16 * gt);
        const gg = Math.round(189 * (1 - gt) + 185 * gt);
        const gb = Math.round(248 * (1 - gt) + 129 * gt);
        r = Math.round(r * (1 - cov) + gr * cov);
        g = Math.round(g * (1 - cov) + gg * cov);
        b = Math.round(b * (1 - cov) + gb * cov);
      }

      // Status pulse dot
      const dDot = Math.hypot(px - dotX, py - dotY) - dotR;
      if (dDot < 0.8) {
        const cov = Math.max(0, Math.min(1, 0.8 - dDot));
        r = Math.round(r * (1 - cov) + 16 * cov);
        g = Math.round(g * (1 - cov) + 225 * cov);
        b = Math.round(b * (1 - cov) + 150 * cov);
      }

      buf[idx] = r;
      buf[idx + 1] = g;
      buf[idx + 2] = b;
      buf[idx + 3] = Math.round(bgAlpha * 255);
    }
  }
  return encodePng(size, size, buf);
}

fs.mkdirSync(OUT_DIR, { recursive: true });
for (const size of [16, 48, 128]) {
  const png = renderIcon(size);
  fs.writeFileSync(path.join(OUT_DIR, `icon${size}.png`), png);
}
console.log('Generated icons in', OUT_DIR);

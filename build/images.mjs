// Tiny PNG/GIF writers so the build needs nothing but Node.
import { deflateSync } from 'node:zlib';

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(buf, start = 0, end = buf.length) {
  let c = 0xffffffff;
  for (let i = start; i < end; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'ascii');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out, 4, 8 + data.length), 8 + data.length);
  return out;
}

// rgba: Uint8Array of width*height*4
export function encodePNG(width, height, rgba) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    Buffer.from(rgba.buffer, rgba.byteOffset + y * width * 4, width * 4).copy(raw, y * (width * 4 + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

export const transparentPNG = (w, h) => encodePNG(w, h, new Uint8Array(w * h * 4));
export const transparentGIF = () => Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');

// The AdCut mark: a rounded tile sliced on the diagonal, the upper piece nudged up and to the
// right so a clean gap shows. Drawn in a 64-unit tile space; the canvas spans 69 units so the
// nudged piece fits. Colours: mint to blue ("Midnight"), grey when switched off.
const TILE = 64, RAD = 19, SPAN = 69;
const inTile = (x, y) => {
  if (x < 0 || y < 0 || x > TILE || y > TILE) return false;
  const dx = Math.max(Math.abs(x - TILE / 2) - (TILE / 2 - RAD), 0);
  const dy = Math.max(Math.abs(y - TILE / 2) - (TILE / 2 - RAD), 0);
  return dx * dx + dy * dy <= RAD * RAD;
};
const below = (x, y) => y > x + 22; // the cut runs from the left edge down to the bottom edge
function tileColour(x, y, off) {
  const t = Math.min(Math.max((x + y) / (2 * TILE), 0), 1);
  const a = off ? [168, 172, 184] : [67, 240, 192];
  const b = off ? [112, 116, 130] : [75, 139, 255];
  return a.map((c, i) => c + (b[i] - c) * t);
}
function iconSample(X, Y, off, nudge) {
  if (inTile(X, Y) && below(X, Y)) return tileColour(X, Y, off).map(c => Math.round(c * 0.84));
  const ux = X - nudge, uy = Y + nudge;
  if (inTile(ux, uy) && !below(ux, uy)) return tileColour(ux, uy, off).map(Math.round);
  return null;
}

export function iconPNG(size, off = false) {
  const ss = 4;
  // Small icons get a wider gap so the cut still reads at 16 px.
  const nudge = Math.max(3.5, (1.5 * SPAN) / size / Math.SQRT2);
  // The store's 128 px icon wants the artwork in the middle 96 px (Chrome Web Store guidelines).
  const span = size >= 128 ? (SPAN * 128) / 96 : SPAN;
  const x0 = (TILE + nudge) / 2 - span / 2, y0 = (TILE - nudge) / 2 - span / 2;
  const px = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const c = iconSample(x0 + ((x + (sx + 0.5) / ss) / size) * span, y0 + ((y + (sy + 0.5) / ss) / size) * span, off, nudge);
          if (!c) continue;
          r += c[0]; g += c[1]; b += c[2]; a++;
        }
      }
      const i = (y * size + x) * 4;
      if (a) {
        px[i] = Math.round(r / a);
        px[i + 1] = Math.round(g / a);
        px[i + 2] = Math.round(b / a);
        px[i + 3] = Math.round((a / (ss * ss)) * 255);
      }
    }
  }
  return encodePNG(size, size, px);
}

// 生成应用图标（纯 Node，无依赖）：粉色圆角方块 + 白色圆 + 音符
const fs = require('fs');
const zlib = require('zlib');
const path = require('path');

// ---------- PNG 编码 ----------
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePNG(width, height, rgba) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0; // filter: none
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;   // bit depth
  ihdr[9] = 6;   // RGBA
  ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---------- 绘图（SDF 抗锯齿） ----------
function makeCanvas(size) {
  return { size, r: new Float32Array(size * size), g: new Float32Array(size * size), b: new Float32Array(size * size), a: new Float32Array(size * size) };
}

function fillShape(cv, sdf, color) {
  const { size } = cv;
  const [cr, cg, cb] = color;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const px = x + 0.5, py = y + 0.5;
      const d = sdf(px, py);
      let cov = 0.5 - d;                    // 1px 软边
      if (cov <= 0) continue;
      if (cov > 1) cov = 1;
      const i = y * size + x;
      const na = cov;
      const oa = cv.a[i];
      const outA = na + oa * (1 - na);
      if (outA <= 0) continue;
      cv.r[i] = (cr * na + cv.r[i] * oa * (1 - na)) / outA;
      cv.g[i] = (cg * na + cv.g[i] * oa * (1 - na)) / outA;
      cv.b[i] = (cb * na + cv.b[i] * oa * (1 - na)) / outA;
      cv.a[i] = outA;
    }
  }
}

// 圆角矩形 SDF
function roundedRectSDF(cx, cy, hw, hh, r) {
  return (x, y) => {
    const qx = Math.abs(x - cx) - (hw - r);
    const qy = Math.abs(y - cy) - (hh - r);
    const ax = Math.max(qx, 0), ay = Math.max(qy, 0);
    return Math.sqrt(ax * ax + ay * ay) + Math.min(Math.max(qx, qy), 0) - r;
  };
}

// 圆 SDF
function circleSDF(cx, cy, r) {
  return (x, y) => Math.hypot(x - cx, y - cy) - r;
}

// 椭圆 SDF（近似）
function ellipseSDF(cx, cy, rx, ry) {
  return (x, y) => {
    const dx = (x - cx) / rx, dy = (y - cy) / ry;
    const k = Math.hypot(dx, dy);
    return (k - 1) * Math.min(rx, ry);
  };
}

// 线段胶囊 SDF（用于符干/符梁）
function capsuleSDF(x1, y1, x2, y2, r) {
  return (x, y) => {
    const vx = x2 - x1, vy = y2 - y1;
    const wx = x - x1, wy = y - y1;
    const len2 = vx * vx + vy * vy;
    let t = len2 > 0 ? (wx * vx + wy * vy) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(wx - vx * t, wy - vy * t) - r;
  };
}

function drawIcon(size) {
  const cv = makeCanvas(size);
  const S = size / 256;                       // 缩放系数（按 256 设计）
  const PINK = [0.984, 0.447, 0.600];         // #FB7299
  const PINK_DARK = [0.914, 0.365, 0.529];    // #E95D87
  const WHITE = [1, 1, 1];

  // 背景圆角方块
  fillShape(cv, roundedRectSDF(128 * S, 128 * S, 122 * S, 122 * S, 58 * S), PINK);
  // 下方深粉装饰条
  fillShape(cv, roundedRectSDF(128 * S, 236 * S, 122 * S, 14 * S, 14 * S), PINK_DARK);

  // 白色圆底
  fillShape(cv, circleSDF(128 * S, 124 * S, 76 * S), WHITE);

  // 音符（双符头 + 符干 + 符梁）用粉色
  fillShape(cv, ellipseSDF(104 * S, 168 * S, 21 * S, 16 * S), PINK);
  fillShape(cv, ellipseSDF(156 * S, 158 * S, 21 * S, 16 * S), PINK);
  fillShape(cv, capsuleSDF(121 * S, 168 * S, 121 * S, 86 * S, 6.5 * S), PINK);
  fillShape(cv, capsuleSDF(173 * S, 158 * S, 173 * S, 76 * S, 6.5 * S), PINK);
  fillShape(cv, capsuleSDF(121 * S, 86 * S, 173 * S, 76 * S, 7.5 * S), PINK);

  // 转 RGBA buffer
  const out = Buffer.alloc(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    out[i * 4] = Math.round(Math.min(1, Math.max(0, cv.r[i])) * 255);
    out[i * 4 + 1] = Math.round(Math.min(1, Math.max(0, cv.g[i])) * 255);
    out[i * 4 + 2] = Math.round(Math.min(1, Math.max(0, cv.b[i])) * 255);
    out[i * 4 + 3] = Math.round(Math.min(1, Math.max(0, cv.a[i])) * 255);
  }
  return out;
}

// 多尺寸 PNG
const sizes = [256, 128, 64, 48, 32, 16];
const outDir = path.join(__dirname, '..', 'release', 'icons');
if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });

const pngs = {};
for (const s of sizes) {
  const rgba = drawIcon(s);
  const png = encodePNG(s, s, rgba);
  fs.writeFileSync(path.join(outDir, `icon-${s}.png`), png);
  pngs[s] = png;
  console.log(`icon-${s}.png: ${png.length} bytes`);
}

// 组装 ICO
const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(sizes.length, 4);

let offset = 6 + 16 * sizes.length;
const entries = [];
for (const s of sizes) {
  const e = Buffer.alloc(16);
  e.writeUInt8(s >= 256 ? 0 : s, 0);
  e.writeUInt8(s >= 256 ? 0 : s, 1);
  e.writeUInt8(0, 2);
  e.writeUInt8(0, 3);
  e.writeUInt16LE(1, 4);
  e.writeUInt16LE(32, 6);
  e.writeUInt32LE(pngs[s].length, 8);
  e.writeUInt32LE(offset, 12);
  offset += pngs[s].length;
  entries.push(e);
}

const ico = Buffer.concat([header, ...entries, ...sizes.map(s => pngs[s])]);
const icoPath = path.join(__dirname, '..', 'release', 'icon.ico');
fs.writeFileSync(icoPath, ico);
console.log(`\nICO: ${icoPath} (${ico.length} bytes, ${sizes.length} 尺寸)`);

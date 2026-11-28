// QQ 音乐加密格式（QMC）解密模块
// 支持：QMC1 (.qmc0/.qmc3/.qmcflac/.qmcogg) 与 QMC2 (.mflac/.mgg/.mmp4 等)
// 算法参考：ownlight6/qmc-decoder (Rust) + jixunmoe/tc_tea
const crypto = require('crypto');

// ============================================================
// TC-TEA：腾讯改版 TEA（16 轮 + 特殊 CBC 模式 + 自定义填充）
// ============================================================
const TEA_ROUNDS = 16;
const TEA_DELTA = 0x9e3779b9;
const SALT_LEN = 2;
const ZERO_LEN = 7;
const FIXED_PADDING_LEN = 1 + SALT_LEN + ZERO_LEN; // = 10

function teaSingleRound(value, sum, key1, key2) {
  const left = (((value << 4) >>> 0) + key1) >>> 0;
  const right = ((value >>> 5) + key2) >>> 0;
  const mid = (sum + value) >>> 0;
  return (left ^ mid ^ right) >>> 0;
}

// TEA ECB 解密一个 64 位块（用 hi/lo 两个 u32 表示）
function teaEcbDecrypt(y, z, key) {
  let sum = Math.imul(TEA_DELTA, TEA_ROUNDS) >>> 0;
  for (let i = 0; i < TEA_ROUNDS; i++) {
    z = (z - teaSingleRound(y, sum, key[2], key[3])) >>> 0;
    y = (y - teaSingleRound(z, sum, key[0], key[1])) >>> 0;
    sum = (sum - TEA_DELTA) >>> 0;
  }
  return { y, z };
}

function parseTeaKey(keyBuf) {
  if (keyBuf.length !== 16) throw new Error('TC-TEA 密钥必须为 16 字节，实际 ' + keyBuf.length);
  return [
    keyBuf.readUInt32BE(0),
    keyBuf.readUInt32BE(4),
    keyBuf.readUInt32BE(8),
    keyBuf.readUInt32BE(12),
  ];
}

/**
 * TC-TEA 解密（tweaked CBC + 自定义填充）
 * 返回明文 Buffer；失败抛异常
 */
function tcTeaDecrypt(cipherBuf, keyBuf) {
  const key = parseTeaKey(keyBuf);
  const inputLen = cipherBuf.length;
  if (inputLen < FIXED_PADDING_LEN || inputLen % 8 !== 0) {
    throw new Error('TC-TEA 数据长度非法: ' + inputLen);
  }

  const plain = Buffer.alloc(inputLen);
  let iv1y = 0, iv1z = 0, iv2y = 0, iv2z = 0;

  for (let off = 0; off < inputLen; off += 8) {
    const cy = cipherBuf.readUInt32BE(off);
    const cz = cipherBuf.readUInt32BE(off + 4);

    const ry = (cy ^ iv2y) >>> 0;
    const rz = (cz ^ iv2z) >>> 0;

    const dec = teaEcbDecrypt(ry, rz, key);

    const py = (dec.y ^ iv1y) >>> 0;
    const pz = (dec.z ^ iv1z) >>> 0;

    plain.writeUInt32BE(py, off);
    plain.writeUInt32BE(pz, off + 4);

    iv1y = cy; iv1z = cz;
    iv2y = dec.y; iv2z = dec.z;
  }

  const padSize = plain[0] & 0b111;
  const startLoc = 1 + padSize + SALT_LEN;
  const endLoc = inputLen - ZERO_LEN;

  // 尾部 7 字节必须全为 0
  let acc = 0;
  for (let i = endLoc; i < inputLen; i++) acc |= plain[i];
  if (acc !== 0) throw new Error('TC-TEA 填充校验失败');
  if (startLoc > endLoc) throw new Error('TC-TEA 填充长度非法');

  return plain.slice(startLoc, endLoc);
}

// 由种子生成简单密钥（用于推导 TEA 密钥）
function simpleMakeKey(seed, size) {
  const result = Buffer.alloc(size);
  for (let i = 0; i < size; i++) {
    const value = seed + i * 0.1;
    result[i] = Math.floor(100.0 * Math.abs(Math.tan(value))) & 0xff;
  }
  return result;
}

// 由 ekey 头部 8 字节推导 TEA 密钥（16 字节）
function deriveTeaKey(ekeyHeader) {
  const simple = simpleMakeKey(106, 8);
  const teaKey = Buffer.alloc(16);
  for (let i = 0; i < 16; i += 2) {
    teaKey[i] = simple[i / 2];
    teaKey[i + 1] = ekeyHeader[i / 2];
  }
  return teaKey;
}

// ============================================================
// ekey 解析 → 原始解密密钥
// ============================================================
const ENCV2_PREFIX = Buffer.from('QQMusic EncV2,Key:', 'utf8');
const ENCV2_STAGE1_KEY = Buffer.from('386ZJY!@#*$%^&)(', 'utf8');
const ENCV2_STAGE2_KEY = Buffer.from('**#!(#$%&^a1cZ,T', 'utf8');

function parseEkey(ekeyStr) {
  const cleaned = String(ekeyStr).replace(/\0/g, '').trim();
  let decoded = Buffer.from(cleaned, 'base64');
  if (decoded.length === 0) throw new Error('ekey 解码为空');

  // EncV2：两阶段 TC-TEA 解密后再 base64 解码
  if (decoded.length >= ENCV2_PREFIX.length && decoded.slice(0, ENCV2_PREFIX.length).equals(ENCV2_PREFIX)) {
    const blob = decoded.slice(ENCV2_PREFIX.length);
    const stage1 = tcTeaDecrypt(blob, ENCV2_STAGE1_KEY);
    const stage2 = tcTeaDecrypt(stage1, ENCV2_STAGE2_KEY);
    decoded = Buffer.from(stage2.toString('utf8'), 'base64');
  }

  if (decoded.length < 8) throw new Error('ekey 解码后过短 (' + decoded.length + ' 字节)');

  const header = decoded.slice(0, 8);
  const body = decoded.slice(8);

  if (body.length === 0) return header;

  // EncV1：用头部推导的密钥解密主体
  const teaKey = deriveTeaKey(header);
  try {
    const decryptedBody = tcTeaDecrypt(body, teaKey);
    return Buffer.concat([header, decryptedBody]);
  } catch (e) {
    // 解密失败 → 视为 API 返回的原始密钥，直接使用完整解码数据
    return decoded;
  }
}

// ============================================================
// QMC1：固定种子的 XOR 密码（.qmc0/.qmc3/.qmcflac/.qmcogg）
// ============================================================
const QMC1_KEY_TABLE = Buffer.from([
  0xc3, 0x4a, 0xd6, 0xca, 0x90, 0x67, 0xf7, 0x52,
  0xd8, 0xa1, 0x66, 0x62, 0x9f, 0x5b, 0x09, 0x00,
  0xc3, 0x5e, 0x95, 0x23, 0x9f, 0x13, 0x11, 0x7e,
  0xd8, 0x92, 0x3f, 0xbc, 0x90, 0xbb, 0x74, 0x0e,
  0xc3, 0x47, 0x74, 0x3d, 0x90, 0xaa, 0x3f, 0x51,
  0xd8, 0xf4, 0x11, 0x84, 0x9f, 0xde, 0x95, 0x1d,
  0xc3, 0xc6, 0x09, 0xd5, 0x9f, 0xfa, 0x66, 0xf9,
  0xd8, 0xf0, 0xf7, 0xa0, 0x90, 0xa1, 0xd6, 0xf3,
]);

function qmc1Mask(offset) {
  let index = (offset % 0x7fff) & 0x7f;
  if (index > 0x3f) index = (0x80 - index) & 0x3f;
  return QMC1_KEY_TABLE[index];
}

function qmc1Decrypt(data) {
  const out = Buffer.from(data);
  for (let i = 0; i < out.length; i++) out[i] ^= qmc1Mask(i);
  return out;
}

// ============================================================
// QMC2 Map 密码（密钥长度 <= 300）
// ============================================================
function scrambleByIndex(value, index) {
  const rotation = (index + 4) & 0b111;
  const left = (value << rotation) & 0xff;
  const right = value >>> rotation;
  return (left | right) & 0xff;
}

class Qmc2MapCrypto {
  constructor(key) {
    this.key = Buffer.from(key);
  }
  mapL(offset) {
    let o = offset;
    if (o > 0x7fff) o %= 0x7fff;
    const index = (o * o + 71214) % this.key.length;
    return scrambleByIndex(this.key[index], index);
  }
  decrypt(offset, buf) {
    for (let i = 0; i < buf.length; i++) buf[i] ^= this.mapL(offset + i);
  }
}

// ============================================================
// QMC2 RC4 密码（密钥长度 > 300）
// ============================================================
const FIRST_SEGMENT_SIZE = 0x80;
const OTHER_SEGMENT_SIZE = 0x1400;
const U64_MAX = 18446744073709551615n;

class Qmc2Rc4Crypto {
  constructor(rc4Key) {
    const n = rc4Key.length;
    this.key = Buffer.from(rc4Key);
    this.n = n;

    const s = new Uint8Array(n);
    for (let i = 0; i < n; i++) s[i] = i & 0xff;

    let j = 0;
    for (let i = 0; i < n; i++) {
      j = (j + s[i] + this.key[i]) % n;
      const t = s[i]; s[i] = s[j]; s[j] = t;
    }
    this.s = s;
    this.hash = Qmc2Rc4Crypto.calcHashBase(this.key);
  }

  static calcHashBase(data) {
    let hash = 1;
    for (const b of data) {
      if (b === 0) continue;
      const nextHash = Math.imul(hash, b) >>> 0;
      if (nextHash === 0 || nextHash <= hash) break;
      hash = nextHash;
    }
    return hash;
  }

  // hash / ((id+1)*seed) * 100，按 Rust 语义（截断为 u64）
  calcSegmentKey(id, seed) {
    if (seed === 0) return U64_MAX;
    const v = (this.hash / ((id + 1) * seed)) * 100;
    if (!isFinite(v)) return U64_MAX;
    return Math.floor(v);
  }

  static modN(v, n) {
    if (typeof v === 'bigint') return Number(v % BigInt(n));
    if (v === U64_MAX || !isFinite(v)) return Number(U64_MAX % BigInt(n));
    return v % n;
  }

  static rc4Derive(n, s, state) {
    state.j = (state.j + 1) % n;
    state.k = (s[state.j] + state.k) % n;
    const t = s[state.j]; s[state.j] = s[state.k]; s[state.k] = t;
    const index = s[state.j] + s[state.k];
    return s[index % n];
  }

  encodeFirstSegment(offset, buf) {
    const n = this.n;
    let off = offset;
    for (let i = 0; i < buf.length; i++) {
      const key1 = this.key[off % n];
      const key2 = this.calcSegmentKey(off, key1);
      buf[i] ^= this.key[Qmc2Rc4Crypto.modN(key2, n)];
      off++;
    }
  }

  encodeOtherSegment(offset, buf) {
    const segId = Math.floor(offset / OTHER_SEGMENT_SIZE);
    const segIdSmall = segId & 0x1ff;

    let discardCount = Qmc2Rc4Crypto.modN(this.calcSegmentKey(segId, this.key[segIdSmall]), 512);
    discardCount += offset % OTHER_SEGMENT_SIZE;

    const n = this.n;
    const s = Uint8Array.from(this.s);
    const state = { j: 0, k: 0 };
    for (let i = 0; i < discardCount; i++) Qmc2Rc4Crypto.rc4Derive(n, s, state);
    for (let i = 0; i < buf.length; i++) buf[i] ^= Qmc2Rc4Crypto.rc4Derive(n, s, state);
  }

  decrypt(offset, buf) {
    let off = offset;
    let len = buf.length;
    let i = 0;

    if (off < FIRST_SEGMENT_SIZE) {
      const chunk = Math.min(len, FIRST_SEGMENT_SIZE - off);
      this.encodeFirstSegment(off, buf.subarray(i, i + chunk));
      i += chunk; len -= chunk; off += chunk;
    }

    const toAlign = off % OTHER_SEGMENT_SIZE;
    if (toAlign !== 0 && len > 0) {
      const chunk = Math.min(len, OTHER_SEGMENT_SIZE - toAlign);
      this.encodeOtherSegment(off, buf.subarray(i, i + chunk));
      i += chunk; len -= chunk; off += chunk;
    }

    while (len > OTHER_SEGMENT_SIZE) {
      this.encodeOtherSegment(off, buf.subarray(i, i + OTHER_SEGMENT_SIZE));
      i += OTHER_SEGMENT_SIZE; len -= OTHER_SEGMENT_SIZE; off += OTHER_SEGMENT_SIZE;
    }

    if (len > 0) {
      this.encodeOtherSegment(off, buf.subarray(i, i + len));
    }
  }
}

function createQmc2Crypto(ekeyStr) {
  const key = parseEkey(ekeyStr);
  if (key.length > 300) return new Qmc2Rc4Crypto(key);
  return new Qmc2MapCrypto(key);
}

// ============================================================
// 尾部格式检测（musicex / QTag / V1）
// ============================================================
function readUtf16LeString(data, offset, maxLen) {
  const end = Math.min(offset + maxLen, data.length);
  let s = '';
  for (let i = offset; i + 1 < end; i += 2) {
    const code = data.readUInt16LE(i);
    if (code === 0) break;
    s += String.fromCharCode(code);
  }
  return s;
}

function detectFooter(data) {
  if (data.length < 8) return { type: 'unknown' };

  // musicex
  if (data.length >= 16 && data.slice(data.length - 8).toString('latin1') === 'musicex\0') {
    const magicStart = data.length - 8;
    const versionStart = magicStart - 4;
    const metaSizeStart = versionStart - 4;
    if (metaSizeStart >= 4) {
      const version = data.readUInt32LE(versionStart);
      const footerSize = data.readUInt32LE(metaSizeStart);
      const metadataSize = footerSize - 16;
      if (version === 1 && metadataSize > 0 && metadataSize <= metaSizeStart) {
        const footerStart = data.length - footerSize;
        const meta = data.subarray(footerStart, metaSizeStart);
        return {
          type: 'musicex',
          songId: meta.length > 4 ? meta.readUInt32LE(0) : 0,
          mid: readUtf16LeString(meta, 0x0c, 60),
          filename: readUtf16LeString(meta, 0x48, 68),
          footerSize,
        };
      }
    }
  }

  const last4 = data.readUInt32LE(data.length - 4);

  // QTag
  if (last4 === 0x67615451) {
    if (data.length >= 12) {
      const metaSizeBe = data.readUInt32BE(data.length - 8);
      const metaEnd = data.length - 8;
      const metaStart = Math.max(0, metaEnd - metaSizeBe);
      const meta = data.subarray(metaStart, metaEnd);
      const comma = meta.indexOf(0x2c);
      if (comma >= 0) {
        const ekey = meta.subarray(0, comma).toString('utf8');
        const rest = meta.subarray(comma + 1);
        const comma2 = rest.indexOf(0x2c);
        if (comma2 >= 0) {
          return { type: 'qtag', ekey, songId: rest.subarray(0, comma2).toString('utf8'), metaSizeBe };
        }
      }
    }
  }

  // V1：末尾 4 字节为密钥长度
  if (last4 > 0 && last4 <= 0x400) {
    return { type: 'v1', keySize: last4 };
  }

  return { type: 'unknown' };
}

// ============================================================
// 统一入口
// ============================================================
const QMC1_EXTS = ['.qmc0', '.qmc2', '.qmc3', '.qmcflac', '.qmcogg'];
const QMC2_EXTS = ['.mflac', '.mflac0', '.mflac1', '.mgg', '.mgg0', '.mgg1', '.mggl', '.mmp4', '.mflach'];

function isQmcFile(filename) {
  const ext = require('path').extname(String(filename)).toLowerCase();
  return QMC1_EXTS.includes(ext) || QMC2_EXTS.includes(ext);
}

function detectAudioFormat(data) {
  if (data.length >= 4 && data.slice(0, 4).toString('latin1') === 'fLaC') return 'flac';
  if (data.length >= 3 && data.slice(0, 3).toString('latin1') === 'ID3') return 'mp3';
  if (data.length >= 2 && data[0] === 0xff && (data[1] & 0xe0) === 0xe0) return 'mp3';
  if (data.length >= 4 && data.slice(0, 4).toString('latin1') === 'OggS') return 'ogg';
  if (data.length >= 8 && data.slice(4, 8).toString('latin1') === 'ftyp') return 'm4a';
  if (data.length >= 12 && data.slice(0, 4).toString('latin1') === 'RIFF') return 'wav';
  return 'unknown';
}

/**
 * 解密 QMC 文件
 * @param {string} inputPath 文件路径
 * @param {object} opts { ekey: string } 手动提供的密钥
 * @returns {{ data: Buffer, format: string, footer: object, needEkey: boolean, info?: object }}
 */
function decryptQmc(inputPath, opts = {}) {
  const fs = require('fs');
  const path = require('path');
  const data = fs.readFileSync(inputPath);
  const ext = path.extname(inputPath).toLowerCase();
  const footer = detectFooter(data);

  // ---- QMC1 ----
  if (QMC1_EXTS.includes(ext)) {
    const len = footer.type === 'v1' ? data.length - 4 - footer.keySize : data.length;
    const decrypted = qmc1Decrypt(data.subarray(0, len));
    return { data: decrypted, format: detectAudioFormat(decrypted), footer };
  }

  // ---- QMC2 ----
  let ekeyStr = opts.ekey ? String(opts.ekey) : null;
  let audioLen = data.length;

  if (footer.type === 'qtag') {
    if (!ekeyStr) ekeyStr = footer.ekey;
    audioLen = data.length - 8 - footer.metaSizeBe;
  } else if (footer.type === 'v1') {
    const keyStart = data.length - 4 - footer.keySize;
    const keyBytes = data.subarray(keyStart, data.length - 4);
    if (!ekeyStr) ekeyStr = keyBytes.toString('base64');
    audioLen = keyStart;
  } else if (footer.type === 'musicex') {
    audioLen = data.length - footer.footerSize;
    if (!ekeyStr) {
      return {
        data: null,
        format: 'unknown',
        footer,
        needEkey: true,
        info: {
          message: '该文件使用 musicex 格式（QQ 音乐 ≥19.57），密钥未嵌入文件中',
          songId: footer.songId,
          mid: footer.mid,
          filename: footer.filename,
        },
      };
    }
  } else if (!ekeyStr) {
    return {
      data: null, format: 'unknown', footer, needEkey: true,
      info: { message: '无法识别文件尾格式，且未提供密钥' },
    };
  }

  const crypto2 = createQmc2Crypto(ekeyStr);
  const decrypted = Buffer.from(data.subarray(0, audioLen));
  crypto2.decrypt(0, decrypted);

  return { data: decrypted, format: detectAudioFormat(decrypted), footer };
}

module.exports = {
  decryptQmc, isQmcFile, detectFooter, detectAudioFormat,
  parseEkey, tcTeaDecrypt, simpleMakeKey, deriveTeaKey,
  qmc1Decrypt, qmc1Mask, Qmc2MapCrypto, Qmc2Rc4Crypto, createQmc2Crypto,
  QMC1_EXTS, QMC2_EXTS,
};

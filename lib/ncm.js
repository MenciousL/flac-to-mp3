// NCM (网易云音乐加密格式) 解密模块
// 格式 (逆向自网易云客户端):
//   [0:8]   magic "CTENFDAM"
//   [8:10]  gap (2字节, 跳过)
//   [10:14] RC4 key blob 长度 (4字节小端)
//   blob   每字节 XOR 0x64 -> AES-128-ECB(CORE_KEY) 解密 -> 前缀 "neteasecloudmusic" + 真正的 RC4 key
//   之后    4字节小端 metadata 长度
//   meta   每字节 XOR 0x63 -> "163 key(Don't modify):" + base64 -> AES-128-ECB(META_KEY) -> "music:" + JSON
//   之后    跳过 4字节 CRC + 5字节 gap = 9 字节
//   之后    4字节小端 封面长度 + 封面数据
//   最后    音频数据 (RC4 流密码加密, 用 RC4 key 解密)
const crypto = require('crypto');
const fs = require('fs');

const CORE_KEY = Buffer.from('hzHRAmso5kInbaxW', 'utf8');      // 解密 RC4 key blob 的 AES key
const META_KEY = Buffer.from('#14ljk_!\\]&0U<(\'', 'utf8');     // 解密 metadata 的 AES key
const KEY_PREFIX = Buffer.from('neteasecloudmusic', 'utf8');   // RC4 key blob 前缀
const META_PLAIN_PREFIX = Buffer.from('163 key(Don\'t modify):', 'utf8');
const META_PREFIX = Buffer.from('music:', 'utf8');

function aes128EcbDecrypt(key, data) {
  // 使用默认 PKCS7 去填充（不要 setAutoPadding(false)）
  const decipher = crypto.createDecipheriv('aes-128-ecb', key, null);
  return Buffer.concat([decipher.update(data), decipher.final()]);
}

// 手动实现 NCM 自定义流密码（KSA 标准 RC4，PRGA 自定义固定索引）
// 参考 ncm2mp3-core: https://docs.rs/ncm2mp3-core/0.3.1/src/ncm2mp3_core/crypto/rc4.rs.html
function ncmStreamCipher(key, data, offset = 0) {
  const S = new Uint8Array(256);
  for (let i = 0; i < 256; i++) S[i] = i;
  let j = 0;
  for (let i = 0; i < 256; i++) {
    j = (j + S[i] + key[i % key.length]) & 0xFF;
    const t = S[i]; S[i] = S[j]; S[j] = t;
  }
  const out = Buffer.alloc(data.length);
  for (let idx = 0; idx < data.length; idx++) {
    const jj = (offset + idx + 1) & 0xFF;
    const a = S[jj];
    const b = S[(a + jj) & 0xFF];
    out[idx] = data[idx] ^ S[(a + b) & 0xFF];
  }
  return out;
}

/**
 * 解密 NCM 文件
 * @param {string} inputPath
 * @returns {{ data: Buffer, format: string, meta: Object|null, cover: Buffer|null }}
 */
function decryptNcm(inputPath) {
  const buf = fs.readFileSync(inputPath);

  if (buf.slice(0, 8).toString('utf8') !== 'CTENFDAM') {
    throw new Error('不是有效的 NCM 文件（缺少 CTENFDAM 魔数）');
  }

  let pos = 8 + 2; // magic + gap

  // 1. RC4 key blob
  const keyBlobLen = buf.readUInt32LE(pos);
  pos += 4;
  if (keyBlobLen <= 0 || keyBlobLen > 64 * 1024 * 1024) throw new Error('RC4 key 长度异常: ' + keyBlobLen);
  const keyBlob = Buffer.from(buf.slice(pos, pos + keyBlobLen));
  pos += keyBlobLen;
  for (let i = 0; i < keyBlob.length; i++) keyBlob[i] ^= 0x64;
  let rc4Key;
  try {
    const keyDec = aes128EcbDecrypt(CORE_KEY, keyBlob);
    if (!keyDec.slice(0, KEY_PREFIX.length).equals(KEY_PREFIX)) {
      throw new Error('RC4 key 前缀校验失败');
    }
    rc4Key = keyDec.slice(KEY_PREFIX.length);
  } catch (e) {
    throw new Error('RC4 key 解密失败: ' + e.message);
  }

  // 2. metadata
  let meta = null;
  if (pos + 4 <= buf.length) {
    const metaLen = buf.readUInt32LE(pos);
    pos += 4;
    if (metaLen > 0 && pos + metaLen <= buf.length) {
      const metaBlob = Buffer.from(buf.slice(pos, pos + metaLen));
      pos += metaLen;
      try {
        for (let i = 0; i < metaBlob.length; i++) metaBlob[i] ^= 0x63;
        if (!metaBlob.slice(0, META_PLAIN_PREFIX.length).equals(META_PLAIN_PREFIX)) {
          throw new Error('meta 前缀校验失败');
        }
        const b64 = metaBlob.slice(META_PLAIN_PREFIX.length).toString('utf8');
        const enc = Buffer.from(b64, 'base64');
        const metaDec = aes128EcbDecrypt(META_KEY, enc);
        if (!metaDec.slice(0, META_PREFIX.length).equals(META_PREFIX)) {
          throw new Error('music: 前缀校验失败');
        }
        meta = JSON.parse(metaDec.slice(META_PREFIX.length).toString('utf8'));
      } catch (e) {
        // metadata 解析失败不影响音频解密
        console.warn('metadata 解析失败:', e.message);
      }
    }
  }

  // 3. 跳过 CRC(4) + gap(5)
  pos += 9;

  // 4. 封面
  let cover = null;
  if (pos + 4 <= buf.length) {
    const coverLen = buf.readUInt32LE(pos);
    pos += 4;
    if (coverLen > 0 && coverLen <= 64 * 1024 * 1024 && pos + coverLen <= buf.length) {
      cover = buf.slice(pos, pos + coverLen);
      pos += coverLen;
    } else if (coverLen > 0 && pos + coverLen > buf.length) {
      // 封面长度异常，可能是最后的音频数据被误读
    }
  }

  // 5. 音频数据 (NCM 自定义流密码解密)
  const audioEnc = buf.slice(pos);
  let data;
  try {
    data = ncmStreamCipher(rc4Key, audioEnc, 0);
  } catch (e) {
    throw new Error('音频数据解密失败: ' + e.message);
  }

  // 判断格式
  let format = 'unknown';
  if (data.length >= 4 && data.slice(0, 4).toString('utf8') === 'fLaC') format = 'flac';
  else if (data.length >= 3 && data.slice(0, 3).toString('utf8') === 'ID3') format = 'mp3';
  else if (data.length >= 2 && data[0] === 0xFF && (data[1] & 0xE0) === 0xE0) format = 'mp3';
  else if (data.length >= 8 && data.slice(4, 8).toString('utf8') === 'ftyp') format = 'm4a';
  else if (data.length >= 12 && data.slice(0, 4).toString('utf8') === 'RIFF' && data.slice(8, 12).toString('utf8') === 'WAVE') format = 'wav';
  else if (data.length >= 4 && data.slice(0, 4).toString('utf8') === 'OggS') format = 'ogg';

  // meta 中可能有格式提示
  if (format === 'unknown' && meta && meta.format) {
    format = String(meta.format).toLowerCase();
  }

  return { data, format, meta, cover };
}

module.exports = { decryptNcm };

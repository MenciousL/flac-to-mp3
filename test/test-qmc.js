// 用官方 Rust 源码里的测试向量验证 JS 实现的正确性
// 运行：npm test
const qmc = require('../lib/qmc');
const fs = require('fs');
const path = require('path');

let pass = 0, fail = 0;
function check(name, actual, expected) {
  const a = Array.isArray(actual) ? actual.join(',') : String(actual);
  const e = Array.isArray(expected) ? expected.join(',') : String(expected);
  if (a === e) { console.log('[PASS]', name); pass++; }
  else { console.log('[FAIL]', name, '\n   actual:', a, '\n   expect:', e); fail++; }
}

console.log('===== 1. simple_make_key =====');
check('simple_make_key(106, 8)', [...qmc.simpleMakeKey(106, 8)], [0x69, 0x56, 0x46, 0x38, 0x2b, 0x20, 0x15, 0x0b]);

console.log('\n===== 2. derive_tea_key =====');
{
  const header = Buffer.from([0xf1, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8]);
  check('derive_tea_key', [...qmc.deriveTeaKey(header)],
    [0x69, 0xf1, 0x56, 0xf2, 0x46, 0xf3, 0x38, 0xf4, 0x2b, 0xf5, 0x20, 0xf6, 0x15, 0xf7, 0x0b, 0xf8]);
}

console.log('\n===== 3. TC-TEA 解密（官方已知数据）=====');
{
  const GOOD = Buffer.from([
    0x91, 0x09, 0x51, 0x62, 0xe3, 0xf5, 0xb6, 0xdc,
    0x6b, 0x41, 0x4b, 0x50, 0xd1, 0xa5, 0xb8, 0x4e,
    0xc5, 0x0d, 0x0c, 0x1b, 0x11, 0x96, 0xfd, 0x3c,
  ]);
  const key = Buffer.from('12345678ABCDEFGH', 'utf8');
  try {
    check('tc_tea_basic_decryption', [...qmc.tcTeaDecrypt(GOOD, key)], [1, 2, 3, 4, 5, 6, 7, 8]);
  } catch (e) { console.log('[FAIL] 抛异常:', e.message); fail++; }
}

console.log('\n===== 4. parse_ekey（官方测试向量）=====');
{
  const ekey = 'VGhpcyBpcyBHFWEh4cjZ1Vi7rJ56XeoPlqGM1sxBGPg7mt89umKclFBr9iqfmFdS';
  try {
    check('parse_ekey', qmc.parseEkey(ekey).toString('utf8'), 'This is a test key for test purpose :D');
  } catch (e) { console.log('[FAIL] 抛异常:', e.message); fail++; }
}

console.log('\n===== 5. QMC2 Map 密码 =====');
{
  const key = Buffer.from([0x41,0x42,0x43,0x44,0x45,0x46,0x47,0x48,0x49,0x4A,0x4B,0x4C,0x4D,0x4E,0x4F,0x50]);
  const c = new qmc.Qmc2MapCrypto(key);
  const d1 = Buffer.alloc(16); c.decrypt(0, d1);
  check('map_l (offset 0)', [...d1], [0x3F,0x8A,0xC1,0x49,0x3F,0x49,0xC1,0x8A,0x3F,0x8A,0xC1,0x49,0x3F,0x49,0xC1,0x8A]);
  const d2 = Buffer.alloc(16); c.decrypt(0x7FFF - 8, d2);
  check('map_l (boundary)', [...d2], [0x8A,0x3F,0x8A,0xC1,0x49,0x3F,0x49,0xC1,0x8A,0x8A,0xC1,0x49,0x3F,0x49,0xC1,0x8A]);
}

console.log('\n===== 6. QMC2 RC4 密码 =====');
{
  check('calc_hash_base([1,99])', qmc.Qmc2Rc4Crypto.calcHashBase(Buffer.from([1, 99])), 1);
  check('calc_hash_base([0xff x16])', qmc.Qmc2Rc4Crypto.calcHashBase(Buffer.alloc(16, 0xff)), 0xfc05fc01);
  const rc4Key = Buffer.alloc(255);
  for (let i = 0; i < 255; i++) rc4Key[i] = i;
  const c = new qmc.Qmc2Rc4Crypto(rc4Key);
  const d = Buffer.alloc(16); c.decrypt(0, d);
  check('rc4 first segment', [...d], [0, 50, 16, 8, 5, 3, 2, 1, 1, 1, 0, 0, 0, 0, 0, 0]);
}

console.log('\n===== 7. QMC1 掩码表 =====');
{
  check('qmc1_mask(0)', qmc.qmc1Mask(0), 0xC3);
  check('qmc1_mask(1)', qmc.qmc1Mask(1), 0x4A);
  const orig = Buffer.from('Hello, World! This is a test of QMC1 decryption.');
  check('qmc1 可逆', qmc.qmc1Decrypt(qmc.qmc1Decrypt(orig)).toString(), orig.toString());
}

console.log('\n===== 8. 实际 mflac 文件分析 =====');
{
  const dir = path.join(__dirname, '..');
  const file = fs.readdirSync(dir).find(f => f.toLowerCase().endsWith('.mflac'));
  if (file) {
    const r = qmc.decryptQmc(path.join(dir, file));
    console.log('  文件:', file);
    console.log('  尾部格式:', r.footer.type);
    console.log('  需要 ekey:', !!r.needEkey);
    console.log('  元数据:', JSON.stringify({ songId: r.footer.songId, mid: r.footer.mid, filename: r.footer.filename }));
  } else {
    console.log('  (未找到 mflac 文件)');
  }
}

console.log(`\n===== 结果: 通过 ${pass} / 失败 ${fail} =====`);
process.exit(fail > 0 ? 1 : 0);

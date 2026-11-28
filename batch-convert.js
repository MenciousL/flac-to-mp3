// 批量转换音乐文件夹中的加密文件 → MP3
// 支持：网易云 .ncm、QQ音乐 .mflac/.mgg/.qmc*、以及常见音频格式
// 用法：node batch-convert.js [源目录] [输出目录] [码率] [ekey]
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { decryptNcm } = require('./lib/ncm');
const { decryptQmc, isQmcFile } = require('./lib/qmc');
const { acquireEkey } = require('./lib/ekey');

if (!process.argv[2]) {
  console.error('用法: node batch-convert.js <源目录> [输出目录] [码率] [ekey]');
  console.error('示例: node batch-convert.js "D:\\Music\\VipSongsDownload" "D:\\Music\\MP3" 320k');
  process.exit(1);
}
const SRC_DIR = path.resolve(process.argv[2]);
const OUT_DIR = process.argv[3] ? path.resolve(process.argv[3]) : path.join(SRC_DIR, 'MP3');
const BITRATE = process.argv[4] || '320k';
const MANUAL_EKEY = process.argv[5] || null;
const FFMPEG_PATH = path.join(__dirname, 'bin', 'ffmpeg.exe');

const TMP_DIR = path.join(__dirname, 'uploads');
if (!fs.existsSync(TMP_DIR)) fs.mkdirSync(TMP_DIR, { recursive: true });
if (!fs.existsSync(OUT_DIR)) fs.mkdirSync(OUT_DIR, { recursive: true });

const SUPPORTED = /\.(ncm|mflac|mflac0|mflac1|mflach|mgg|mgg0|mgg1|mggl|mmp4|qmc0|qmc2|qmc3|qmcflac|qmcogg|flac|wav|ape|m4a|aac|ogg|opus|wma|mp3)$/i;
const files = fs.readdirSync(SRC_DIR).filter(f => SUPPORTED.test(f));
console.log(`找到 ${files.length} 个待转换文件，输出到: ${OUT_DIR}`);
if (MANUAL_EKEY) console.log('已提供手动 ekey');

function parseArtistTitle(filename) {
  const base = path.basename(filename, path.extname(filename));
  const idx = base.indexOf(' - ');
  if (idx > 0) {
    return { artist: base.slice(0, idx).trim(), title: base.slice(idx + 3).trim() };
  }
  return { artist: '', title: base.trim() };
}

// 解密（如需要）并返回临时文件路径 + 格式
async function decryptToTemp(src, file, index) {
  const ext = path.extname(file).toLowerCase();

  if (ext === '.ncm') {
    const r = decryptNcm(src);
    const tmp = path.join(TMP_DIR, `batch_${index}_${Date.now()}.${r.format === 'unknown' ? 'flac' : r.format}`);
    fs.writeFileSync(tmp, r.data);
    return { tmp, format: r.format };
  }

  if (isQmcFile(file)) {
    let r = decryptQmc(src, { ekey: MANUAL_EKEY });
    if (r.needEkey) {
      const footer = r.footer || {};
      if (!footer.filename || !footer.mid) {
        throw new Error('无法识别尾部格式且未提供 ekey');
      }
      const acq = await acquireEkey({
        filename: footer.filename,
        songmid: footer.mid,
        logger: (m) => console.log('   [ekey]', m),
      });
      if (!acq.success) throw new Error(acq.message || '无法获取密钥');
      r = decryptQmc(src, { ekey: acq.ekey });
    }
    if (r.format === 'unknown') throw new Error('解密后格式无法识别（密钥可能不正确）');
    const tmp = path.join(TMP_DIR, `batch_${index}_${Date.now()}.${r.format}`);
    fs.writeFileSync(tmp, r.data);
    return { tmp, format: r.format };
  }

  return { tmp: src, format: ext.replace('.', ''), direct: true };
}

async function convert(file, index) {
  const src = path.join(SRC_DIR, file);
  console.log(`[${index + 1}/${files.length}] ${file}`);
  let prep;
  try {
    prep = await decryptToTemp(src, file, index);
  } catch (e) {
    console.error(`  ❌ ${e.message}`);
    return false;
  }

  const { artist, title } = parseArtistTitle(file);
  const outFile = path.join(OUT_DIR, path.basename(file, path.extname(file)) + '.mp3');
  const args = ['-y', '-i', prep.tmp, '-vn', '-codec:a', 'libmp3lame', '-b:a', BITRATE, '-id3v2_version', '3'];
  if (artist) args.push('-metadata', `artist=${artist}`);
  if (title) args.push('-metadata', `title=${title}`);
  args.push(outFile);

  return new Promise((resolve) => {
    execFile(FFMPEG_PATH, args, { maxBuffer: 64 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (!prep.direct) fs.unlink(prep.tmp, () => {});
      if (err) {
        const detail = (stderr || '').toString().split('\n').filter(l => l.trim()).slice(-2).join(' ');
        console.error(`  ❌ 转码失败: ${detail || err.message}`);
        return resolve(false);
      }
      const size = fs.statSync(outFile).size;
      console.log(`  ✅ 完成: ${path.basename(outFile)} (${(size / 1024 / 1024).toFixed(1)} MB)`);
      resolve(true);
    });
  });
}

async function main() {
  const CONCURRENCY = 4;
  let next = 0, ok = 0, fail = 0;
  const failures = [];

  async function worker() {
    while (next < files.length) {
      const idx = next++;
      const file = files[idx];
      const success = await convert(file, idx);
      if (success) ok++; else { fail++; failures.push(file); }
    }
  }

  const workers = [];
  for (let i = 0; i < Math.min(CONCURRENCY, files.length); i++) workers.push(worker());
  await Promise.all(workers);

  console.log(`\n===== 完成: 成功 ${ok} / 失败 ${fail} / 共 ${files.length} =====`);
  console.log('输出目录:', OUT_DIR);
  if (failures.length) {
    console.log('\n失败列表:');
    failures.forEach(f => console.log('  ' + f));
  }
}

main().catch(e => { console.error('运行出错:', e.message); process.exit(1); });

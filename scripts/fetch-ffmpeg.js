#!/usr/bin/env node
/**
 * 下载 Windows x64 版 ffmpeg 到 bin/ffmpeg.exe
 *
 * 用法：
 *   npm run fetch-ffmpeg            # 从 BtbN 的 GitHub Releases 下载（约 80 MB）
 *   npm run fetch-ffmpeg -- <url>   # 指定 zip 地址（内网/镜像）
 *   npm run fetch-ffmpeg -- --force # 已存在也重新下载
 *
 * 也可以直接把自己已有的 ffmpeg.exe 放进 bin/ 目录，或安装系统级 ffmpeg 并加入 PATH。
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');

const BIN_DIR = path.join(__dirname, '..', 'bin');
const TARGET = path.join(BIN_DIR, 'ffmpeg.exe');
const DEFAULT_URL =
  'https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl.zip';

const args = process.argv.slice(2);
const force = args.includes('--force');
const urlArg = args.find((a) => !a.startsWith('--'));
const url = urlArg || process.env.FFMPEG_ZIP_URL || DEFAULT_URL;

if (process.platform !== 'win32') {
  console.error('此脚本只用于 Windows。其他平台请用包管理器安装 ffmpeg，或设置 FFMPEG_PATH。');
  process.exit(1);
}

if (fs.existsSync(TARGET) && !force) {
  console.log('ffmpeg 已存在：' + TARGET);
  console.log('如需重新下载，执行：npm run fetch-ffmpeg -- --force');
  process.exit(0);
}

async function download(from, dest) {
  console.log('下载地址: ' + from);
  let res;
  try {
    res = await fetch(from, { redirect: 'follow' });
  } catch (e) {
    throw new Error('网络请求失败：' + e.message);
  }
  if (!res.ok || !res.body) throw new Error('HTTP ' + res.status + ' ' + res.statusText);

  const total = Number(res.headers.get('content-length') || 0);
  let got = 0;
  let lastLog = 0;

  const body = Readable.fromWeb(res.body);
  body.on('data', (chunk) => {
    got += chunk.length;
    const now = Date.now();
    if (now - lastLog > 800) {
      lastLog = now;
      const shown = total ? ((got / total) * 100).toFixed(1) + '%' : (got / 1048576).toFixed(1) + ' MB';
      process.stdout.write('\r  已下载 ' + shown + '        ');
    }
  });
  await pipeline(body, fs.createWriteStream(dest));
  process.stdout.write('\r  下载完成，共 ' + (got / 1048576).toFixed(1) + ' MB\n');
}

function findFile(dir, name) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const hit = findFile(full, name);
      if (hit) return hit;
    } else if (entry.name.toLowerCase() === name.toLowerCase()) {
      return full;
    }
  }
  return null;
}

async function main() {
  const stamp = Date.now();
  const tmpZip = path.join(os.tmpdir(), 'ffmpeg-dl-' + stamp + '.zip');
  const tmpDir = path.join(os.tmpdir(), 'ffmpeg-dl-' + stamp);

  try {
    await download(url, tmpZip);

    console.log('解压中...');
    fs.mkdirSync(tmpDir, { recursive: true });
    execFileSync(
      'powershell',
      [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-Command',
        "Expand-Archive -LiteralPath '" + tmpZip.replace(/'/g, "''") +
          "' -DestinationPath '" + tmpDir.replace(/'/g, "''") + "' -Force",
      ],
      { stdio: 'inherit' }
    );

    const found = findFile(tmpDir, 'ffmpeg.exe');
    if (!found) throw new Error('压缩包里没有找到 ffmpeg.exe');

    fs.mkdirSync(BIN_DIR, { recursive: true });
    fs.copyFileSync(found, TARGET);
    console.log('已放置到: ' + TARGET);

    try {
      execFileSync(TARGET, ['-version'], { stdio: 'ignore' });
      console.log('自检通过：ffmpeg 可以正常执行');
    } catch (e) {
      console.warn('警告：ffmpeg 已就位但执行失败，请检查杀毒软件拦截：' + e.message);
    }
  } finally {
    try { fs.unlinkSync(tmpZip); } catch (e) { /* 忽略 */ }
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) { /* 忽略 */ }
  }
}

main().catch((e) => {
  console.error('\n失败：' + e.message);
  console.error('可以手动下载 ffmpeg.exe 放到 bin/ 目录，或安装系统 ffmpeg 后加入 PATH。');
  process.exit(1);
});

// 用正斜杠路径重新打包（符合 ZIP 规范，避免解压时出现异常文件名）
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const srcDir = path.join(__dirname, '..', 'release', '音频转换工具');
const outZip = path.join(__dirname, '..', '音频转换工具.zip');
const tmpZip = outZip + '.tmp';

if (fs.existsSync(tmpZip)) fs.unlinkSync(tmpZip);
if (fs.existsSync(outZip)) fs.unlinkSync(outZip);

// 收集所有条目（文件 + 空目录）
const entries = [];
function walk(dir, rel) {
  const items = fs.readdirSync(dir, { withFileTypes: true });
  for (const it of items) {
    const full = path.join(dir, it.name);
    const relPath = rel ? rel + '/' + it.name : it.name;
    if (it.isDirectory()) {
      const sub = fs.readdirSync(full);
      if (sub.length === 0) {
        entries.push({ name: relPath + '/', dir: true });
      } else {
        walk(full, relPath);
      }
    } else {
      entries.push({ name: relPath, full, size: fs.statSync(full).size });
    }
  }
}
walk(srcDir, '');

// 用 PowerShell 的 .NET ZipArchive 手动写入（正斜杠）
const manifest = JSON.stringify(entries.map(e => ({ n: e.name, f: e.full || null, d: !!e.dir })));
const manifestPath = path.join(require('os').tmpdir(), 'zip-manifest-' + Date.now() + '.json');
fs.writeFileSync(manifestPath, manifest, 'utf8');

const ps = `
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$manifest = Get-Content -Raw -Encoding UTF8 '${manifestPath.replace(/'/g, "''")}' | ConvertFrom-Json
$zip = [System.IO.Compression.ZipFile]::Open('${tmpZip.replace(/'/g, "''")}', [System.IO.Compression.ZipArchiveMode]::Create, [System.Text.Encoding]::UTF8)
foreach ($item in $manifest) {
  if ($item.d) {
    $e = $zip.CreateEntry($item.n, [System.IO.Compression.CompressionLevel]::NoCompression)
  } else {
    $e = $zip.CreateEntry($item.n, [System.IO.Compression.CompressionLevel]::Optimal)
    $stream = $e.Open()
    $bytes = [System.IO.File]::ReadAllBytes($item.f)
    $stream.Write($bytes, 0, $bytes.Length)
    $stream.Close()
  }
}
$zip.Dispose()
`;
const enc = Buffer.from(ps, 'utf16le').toString('base64');
execFileSync('powershell', ['-NoProfile', '-EncodedCommand', enc], { stdio: 'inherit' });

fs.renameSync(tmpZip, outZip);
fs.unlinkSync(manifestPath);

const stat = fs.statSync(outZip);
console.log(`\nZIP 完成: ${outZip}`);
console.log(`大小: ${(stat.length / 1024 / 1024).toFixed(1)} MB, 条目数: ${entries.length}`);

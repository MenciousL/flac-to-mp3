const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { decryptNcm } = require('./lib/ncm');
const { decryptQmc, isQmcFile } = require('./lib/qmc');
const { acquireEkey, credentialStatus } = require('./lib/ekey');

const app = express();
const PORT = 3088;

// ---------- 崩溃防护：任何未捕获异常都不应让服务退出 ----------
// （服务一旦退出，网页上传就会表现为"网络错误"，用户无法自助恢复）
process.on('uncaughtException', (err) => {
  console.error('[未捕获异常] 服务继续运行:', err && err.stack ? err.stack.split('\n')[0] : err);
});
process.on('unhandledRejection', (reason) => {
  console.error('[未处理的Promise拒绝] 服务继续运行:', reason && reason.message ? reason.message : reason);
});

// 查找 ffmpeg：优先系统 PATH，其次项目内静态二进制
const FFMPEG_PATH = (() => {
  const candidates = [
    process.env.FFMPEG_PATH,
    path.join(__dirname, 'bin', 'ffmpeg.exe'),
    path.join(__dirname, 'node_modules', 'ffmpeg-static', 'ffmpeg.exe'),
  ].filter(Boolean);
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return 'ffmpeg'; // 回退到系统 PATH
})();

const UPLOAD_DIR = path.join(__dirname, 'uploads');
const OUTPUT_DIR = path.join(__dirname, 'output');
for (const d of [UPLOAD_DIR, OUTPUT_DIR]) {
  if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
}

// 预置输出文件夹候选
function presetFolders() {
  const home = process.env.USERPROFILE || 'C:\\Users\\' + (process.env.USERNAME || '');
  const candidates = [
    { label: '项目默认 output', path: OUTPUT_DIR },
    { label: '桌面', path: path.join(home, 'Desktop') },
    { label: '下载', path: path.join(home, 'Downloads') },
    { label: '音乐', path: path.join(home, 'Music') },
    { label: '文档', path: path.join(home, 'Documents') },
  ];
  return candidates.map(c => ({ ...c, exists: fs.existsSync(c.path) }));
}

// 校验并解析输出目录：必须为绝对路径；不存在则自动创建
function resolveOutputDir(req) {
  const raw = (req.body && req.body.outputDir) ? String(req.body.outputDir).trim() : '';
  if (!raw) return OUTPUT_DIR;
  if (!path.isAbsolute(raw)) {
    const err = new Error('输出文件夹必须是绝对路径，例如 D:\\Music\\mp3');
    err.status = 400;
    throw err;
  }
  if (!fs.existsSync(raw)) fs.mkdirSync(raw, { recursive: true });
  if (!fs.statSync(raw).isDirectory()) {
    const err = new Error('输出路径不是文件夹: ' + raw);
    err.status = 400;
    throw err;
  }
  return raw;
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOAD_DIR),
  filename: (req, file, cb) => {
    const id = crypto.randomBytes(8).toString('hex');
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, `${id}${ext || '.flac'}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 2 * 1024 * 1024 * 1024 }, // 2GB 上限
  fileFilter: (req, file, cb) => {
    const ok = /\.(flac|wav|ape|m4a|aac|ogg|opus|wma|mp3|ncm|mflac|mflac0|mflac1|mflach|mgg|mgg0|mgg1|mggl|mmp4|qmc0|qmc2|qmc3|qmcflac|qmcogg)$/i.test(file.originalname);
    cb(ok ? null : new Error('仅支持音频文件：flac/wav/ape/m4a/aac/ogg/opus/wma/mp3、网易云 ncm、QQ音乐 mflac/mgg/qmc*'), ok);
  },
});

// 静态页面
app.use(express.static(path.join(__dirname, 'public')));

// multer/busboy 会把 multipart 头里的 UTF-8 文件名按 latin1 解析，这里转回 UTF-8
function fixEncoding(name) {
  try {
    const buf = Buffer.from(name, 'latin1');
    const utf8 = buf.toString('utf8');
    // 如果转换后含替换字符，说明原本就是 ASCII，保持原样
    return utf8.includes('\uFFFD') ? name : utf8;
  } catch (e) {
    return name;
  }
}

// 清理文件名：只去掉 Windows 不允许的字符，其余全部保留（中文、空格、&、括号、逗号等）
function sanitizeFilename(name) {
  return path.basename(name).replace(/[\\/:*?"<>|\x00-\x1f]/g, '_');
}

// 把任意加密/普通音频文件准备好，返回 { inputPath, displayName }：
//  - .ncm（网易云）先解密成临时文件
//  - .mflac/.mgg/.qmc*（QQ音乐）先解密成临时文件
//  - 其他格式直接用上传文件
async function prepareInput(file, opts = {}) {
  const originalName = fixEncoding(file.originalname);
  const ext = path.extname(originalName).toLowerCase();
  const baseName = path.basename(originalName, path.extname(originalName));
  const displayName = sanitizeFilename(baseName) + '.mp3';

  // 网易云 NCM
  if (ext === '.ncm') {
    try {
      const r = decryptNcm(file.path);
      fs.unlink(file.path, () => {});
      const tmpPath = path.join(UPLOAD_DIR, path.basename(file.path) + '.' + (r.format === 'unknown' ? 'flac' : r.format));
      fs.writeFileSync(tmpPath, r.data);
      return { inputPath: tmpPath, displayName };
    } catch (e) {
      fs.unlink(file.path, () => {});
      throw new Error('NCM 解密失败: ' + e.message);
    }
  }

  // QQ 音乐 QMC
  if (isQmcFile(originalName)) {
    let result;
    try {
      result = decryptQmc(file.path, { ekey: opts.ekey });
    } catch (e) {
      fs.unlink(file.path, () => {});
      throw new Error('QQ音乐解密失败: ' + e.message);
    }

    // musicex 等无内嵌密钥的格式：尝试自动获取 ekey
    if (result.needEkey) {
      const info = result.info || {};
      const footer = result.footer || {};
      if (!footer.filename || !footer.mid) {
        fs.unlink(file.path, () => {});
        const err = new Error((info.message || '无法识别文件格式') + '，且未提供 ekey');
        err.needEkey = true;
        throw err;
      }
      const acq = await acquireEkey({
        filename: footer.filename,
        songmid: footer.mid,
        manualAuthst: opts.authst,
        manualUin: opts.uin,
        logger: (m) => console.log('[ekey]', m),
      });
      if (!acq.success) {
        fs.unlink(file.path, () => {});
        const err = new Error(
          (acq.message || '无法获取解密密钥') +
          '\n\n该文件为 QQ 音乐新版加密格式（musicex），密钥不在文件内，需要联网向 QQ 音乐服务器获取。' +
          '\n解决办法：\n' +
          '1. 在运行本工具的电脑上安装并登录 QQ 音乐，然后重试（工具会自动读取凭据）\n' +
          '2. 在网页上手动填入 ekey（如果你有的话）\n' +
          '3. 用旧版 QQ 音乐（≤19.51）重新下载一次，旧版会把密钥写进文件，就能离线转换'
        );
        err.needEkey = true;
        err.code = acq.error;
        throw err;
      }
      result = decryptQmc(file.path, { ekey: acq.ekey });
    }

    fs.unlink(file.path, () => {});
    if (result.format === 'unknown') {
      throw new Error('QQ音乐解密后格式无法识别（可能是密钥不正确，或该变种暂不支持）');
    }
    const tmpPath = path.join(UPLOAD_DIR, path.basename(file.path) + '.' + result.format);
    fs.writeFileSync(tmpPath, result.data);
    return { inputPath: tmpPath, displayName };
  }

  return { inputPath: file.path, displayName };
}

// 转换接口：接收音频文件，转成 MP3
app.post('/api/convert', upload.single('audio'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: '没有收到文件' });

  const bitrate = req.body.bitrate || '320k';
  let outDir;
  try {
    outDir = resolveOutputDir(req);
  } catch (e) {
    fs.unlink(req.file.path, () => {});
    return res.status(e.status || 400).json({ error: e.message });
  }

  let prep;
  try {
    prep = await prepareInput(req.file, {
      ekey: req.body.ekey,
      authst: req.body.authst,
      uin: req.body.uin,
    });
  } catch (e) {
    return res.status(400).json({ error: e.message, needEkey: !!e.needEkey, code: e.code });
  }

  const inputPath = prep.inputPath;
  const outputPath = path.join(outDir, prep.displayName);
  const displayName = prep.displayName;

  const args = ['-y', '-i', inputPath, '-vn', '-codec:a', 'libmp3lame', '-b:a', bitrate, '-map_metadata', '0', '-id3v2_version', '3', outputPath];

  execFile(FFMPEG_PATH, args, { maxBuffer: 64 * 1024 * 1024 }, (ffErr, stdout, stderr) => {
    fs.unlink(inputPath, () => {});
    if (ffErr) {
      const detail = (stderr || '').toString().split('\n').filter(l => l.trim()).slice(-3).join('\n');
      return res.status(500).json({ error: '转换失败：' + (detail || ffErr.message) });
    }
    fs.stat(outputPath, (statErr, stat) => {
      if (statErr) return res.status(500).json({ error: '输出文件不可读' });
      res.json({
        success: true,
        filename: displayName,
        size: stat.size,
        outputDir: outDir,
        downloadUrl: '/api/download/' + encodeURIComponent(displayName) + '?dir=' + encodeURIComponent(outDir),
        displayName,
      });
    });
  });
});

// 批量转换接口（并发受控）
app.post('/api/convert-batch', upload.array('audio', 50), async (req, res) => {
  if (!req.files || req.files.length === 0) return res.status(400).json({ error: '没有收到文件' });

  const bitrate = req.body.bitrate || '320k';
  let outDir;
  try {
    outDir = resolveOutputDir(req);
  } catch (e) {
    for (const f of req.files) fs.unlink(f.path, () => {});
    return res.status(e.status || 400).json({ error: e.message });
  }

  const concurrency = Math.min(4, req.files.length);
  const results = new Array(req.files.length);
  let next = 0;
  let done = 0;

  const worker = async (file, index) => {
    const originalName = fixEncoding(file.originalname);
    let prep;
    try {
      prep = await prepareInput(file, {
        ekey: req.body.ekey,
        authst: req.body.authst,
        uin: req.body.uin,
      });
    } catch (e) {
      results[index] = { file: originalName, success: false, error: e.message };
      done++;
      if (done === req.files.length) res.json({ success: true, total: req.files.length, outputDir: outDir, results });
      return;
    }

    const inputPath = prep.inputPath;
    const outputPath = path.join(outDir, prep.displayName);
    const displayName = prep.displayName;
    const args = ['-y', '-i', inputPath, '-vn', '-codec:a', 'libmp3lame', '-b:a', bitrate, '-map_metadata', '0', '-id3v2_version', '3', outputPath];

    await new Promise((resolve) => {
      execFile(FFMPEG_PATH, args, { maxBuffer: 64 * 1024 * 1024 }, (ffErr, stdout, stderr) => {
        fs.unlink(inputPath, () => {});
        if (ffErr) {
          const detail = (stderr || '').toString().split('\n').filter(l => l.trim()).slice(-2).join(' ');
          results[index] = { file: originalName, success: false, error: '转换失败：' + (detail || ffErr.message) };
        } else {
          results[index] = {
            file: originalName,
            success: true,
            displayName,
            downloadUrl: '/api/download/' + encodeURIComponent(displayName) + '?dir=' + encodeURIComponent(outDir),
          };
        }
        done++;
        if (done === req.files.length) {
          res.json({ success: true, total: req.files.length, outputDir: outDir, results });
        }
        resolve();
      });
    });
  };

  const run = async () => {
    const tasks = [];
    for (let i = 0; i < concurrency; i++) tasks.push(loop());
    async function loop() {
      while (next < req.files.length) {
        const idx = next++;
        await worker(req.files[idx], idx);
      }
    }
    await Promise.all(tasks);
  };
  run().catch(() => res.status(500).json({ error: '服务器内部错误' }));
});

// 下载接口（支持 ?dir= 指定输出目录）
app.get('/api/download/:name', (req, res) => {
  const name = decodeURIComponent(req.params.name);
  const dir = req.query.dir ? String(req.query.dir) : OUTPUT_DIR;
  const filePath = path.join(dir, path.basename(name));
  if (!fs.existsSync(filePath)) return res.status(404).json({ error: '文件不存在' });
  // 第二个参数指定下载文件名（保持原始文件名，支持中文/特殊字符）
  res.download(filePath, path.basename(name), (err) => { if (err) res.status(500).end(); });
});

// 输出文件夹候选列表
app.get('/api/folders', (req, res) => {
  res.json({ folders: presetFolders() });
});

// 目录浏览接口：列出指定路径下的子文件夹，支持逐级导航
app.get('/api/browse', (req, res) => {
  const raw = req.query.path ? String(req.query.path) : '';
  let current;

  if (!raw) {
    // 无 path：返回磁盘根目录列表（Windows 盘符）
    const drives = [];
    try {
      const execSync = require('child_process').execSync;
      const out = execSync('wmic logicaldisk get name', { encoding: 'utf8', windowsHide: true });
      out.split(/\r?\n/).forEach(line => {
        const m = line.trim().match(/^([A-Za-z]):$/);
        if (m) drives.push(m[1] + ':\\');
      });
    } catch (e) { /* wmic 不可用时忽略 */ }
    if (drives.length === 0) drives.push('C:\\');
    return res.json({ current: null, parent: null, subdirs: drives.map(d => ({ name: d, path: d })), isDrive: true });
  }

  if (!path.isAbsolute(raw)) return res.status(400).json({ error: '路径必须是绝对路径' });
  if (!fs.existsSync(raw)) return res.status(404).json({ error: '路径不存在: ' + raw });
  if (!fs.statSync(raw).isDirectory()) return res.status(400).json({ error: '不是文件夹: ' + raw });

  let subdirs = [];
  try {
    subdirs = fs.readdirSync(raw, { withFileTypes: true })
      .filter(d => d.isDirectory() && !d.name.startsWith('$'))
      .map(d => {
        const p = path.join(raw, d.name);
        let size = null;
        try {
          const st = fs.statSync(p);
          size = st.size;
        } catch (e) { /* 跳过无权限目录 */ }
        return { name: d.name, path: p, size };
      })
      .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
  } catch (e) {
    return res.status(403).json({ error: '无权访问: ' + raw });
  }

  // 上一级（如果当前不是盘符根目录）
  const parent = path.dirname(raw) === raw ? null : path.dirname(raw);

  res.json({ current: raw, parent, subdirs });
});

// 打开资源管理器（Windows），可定位到具体文件
app.post('/api/open-folder', express.json(), (req, res) => {
  const target = req.body && req.body.path ? String(req.body.path) : OUTPUT_DIR;
  if (!path.isAbsolute(target)) return res.status(400).json({ error: '路径必须是绝对路径' });
  const dirPart = fs.existsSync(target) && fs.statSync(target).isDirectory() ? target : path.dirname(target);
  // Windows 下用 explorer 打开，并通过 /select 定位文件
  const arg = fs.existsSync(target) && fs.statSync(target).isFile()
    ? `/select,"${target}"`
    : `"${dirPart}"`;
  const { exec } = require('child_process');
  exec(`explorer.exe ${arg}`, (err) => {
    // explorer 经常返回非零退出码但实际成功，忽略错误
    res.json({ success: true, opened: dirPart });
  });
});

// 弹出 Windows 原生文件夹选择对话框（与系统"选择文件夹"界面一致）
app.post('/api/pick-folder', (req, res) => {
  const { exec } = require('child_process');
  const resultFile = path.join(UPLOAD_DIR, 'pick-result-' + crypto.randomBytes(6).toString('hex') + '.txt');
  const ps = `
Add-Type -AssemblyName System.Windows.Forms
$dlg = New-Object System.Windows.Forms.FolderBrowserDialog
$dlg.Description = '请选择 MP3 输出文件夹'
$dlg.ShowNewFolderButton = $true
try { $dlg.SelectedPath = '${(req.body && req.body.startPath) ? String(req.body.startPath).replace(/'/g, "''") : OUTPUT_DIR}' } catch {}
if ($dlg.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
  $bytes = [System.Text.Encoding]::UTF8.GetBytes($dlg.SelectedPath)
  Set-Content -Path '${resultFile}' -Value ('PICKED:' + [Convert]::ToBase64String($bytes)) -Encoding ASCII
} else {
  Set-Content -Path '${resultFile}' -Value 'CANCELED' -Encoding ASCII
}
`;
  const encoded = Buffer.from(ps, 'utf16le').toString('base64');
  exec(`powershell -NoProfile -EncodedCommand ${encoded}`, { timeout: 600000, windowsHide: false }, (err) => {
    // 读取结果文件
    fs.readFile(resultFile, 'utf8', (readErr, content) => {
      fs.unlink(resultFile, () => {});
      const out = readErr ? '' : String(content || '').trim();
      if (out.startsWith('PICKED:')) {
        try {
          const dir = Buffer.from(out.slice(7), 'base64').toString('utf8');
          return res.json({ success: true, path: dir });
        } catch (e) {
          return res.json({ success: false, error: '解析路径失败' });
        }
      }
      if (out === 'CANCELED') return res.json({ success: false, canceled: true });
      if (err && err.killed) return res.json({ success: false, error: '选择超时' });
      res.json({ success: false, error: '未能弹出选择框（请确认服务器在可交互会话中运行）' });
    });
  });
});

// 清理接口：删除所有输出文件
app.post('/api/clean', (req, res) => {
  try {
    const files = fs.readdirSync(OUTPUT_DIR);
    let count = 0;
    for (const f of files) {
      fs.unlinkSync(path.join(OUTPUT_DIR, f));
      count++;
    }
    res.json({ success: true, removed: count });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// 全局错误处理（multer 错误等）
app.use((err, req, res, next) => {
  console.error('中间件错误:', err.message);
  if (err instanceof multer.MulterError) {
    return res.status(400).json({ error: '上传错误: ' + err.message });
  }
  res.status(400).json({ error: err.message || '请求错误' });
});

// 健康检查
app.get('/api/health', (req, res) => {
  res.json({ ok: true, ffmpeg: FFMPEG_PATH, ffmpegExists: fs.existsSync(FFMPEG_PATH) });
});

// QQ 音乐登录状态（用于提示能否自动获取 mflac 密钥）
app.get('/api/qqmusic-status', (req, res) => {
  try {
    res.json(credentialStatus());
  } catch (e) {
    res.json({ qqMusicInstalled: false, error: e.message });
  }
});

// 启动服务：仅监听本机回环地址（避免 Windows 防火墙拦截/弹窗），
// 端口被占用时自动顺延，并可按需自动打开浏览器
const BIND_HOST = process.env.BIND_HOST || '127.0.0.1';

function startServer(port, attempt = 0) {
  const server = app.listen(port, BIND_HOST);
  server.on('listening', () => {
    const url = `http://127.0.0.1:${port}`;
    console.log(`FLAC→MP3 转换服务已启动: ${url}`);
    console.log(`监听地址: ${BIND_HOST}:${port}（仅本机可访问，不触发防火墙）`);
    console.log(`ffmpeg 路径: ${FFMPEG_PATH} (存在: ${fs.existsSync(FFMPEG_PATH)})`);
    // 记录实际端口与进程号，供启动器使用
    try { fs.writeFileSync(path.join(__dirname, '.port'), String(port)); } catch (e) {}
    try { fs.writeFileSync(path.join(__dirname, '.pid'), String(process.pid)); } catch (e) {}
    if (process.env.AUTO_OPEN === '1') {
      const { exec } = require('child_process');
      exec(`start "" "${url}"`, { shell: 'cmd.exe' }, () => {});
    }
  });
  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE' && attempt < 20) {
      console.log(`端口 ${port} 被占用，尝试 ${port + 1} ...`);
      startServer(port + 1, attempt + 1);
    } else {
      console.error('启动失败:', err.message);
      process.exit(1);
    }
  });
}

startServer(parseInt(process.env.PORT || String(PORT), 10));
const dropZone = document.getElementById('dropZone');
const fileInput = document.getElementById('fileInput');
const pickBtn = document.getElementById('pickBtn');
const convertBtn = document.getElementById('convertBtn');
const clearBtn = document.getElementById('clearBtn');
const bitrateSel = document.getElementById('bitrate');
const fileListCard = document.getElementById('fileListCard');
const fileList = document.getElementById('fileList');
const fileCount = document.getElementById('fileCount');
const fileSum = document.getElementById('fileSum');
const statusEl = document.getElementById('status');
const outputDirSel = document.getElementById('outputDirSel');
const browseBtn = document.getElementById('browseBtn');
const customDirBtn = document.getElementById('customDirBtn');
const customDirRow = document.getElementById('customDirRow');
const customDirInput = document.getElementById('customDirInput');
const useCustomDirBtn = document.getElementById('useCustomDirBtn');
const advToggle = document.getElementById('advToggle');
const advBody = document.getElementById('advBody');
const advArrow = document.getElementById('advArrow');
const ekeyInput = document.getElementById('ekeyInput');
const qqStatus = document.getElementById('qqStatus');

let files = [];        // { file, li, progress, status, done }
let converting = false;
let currentOutputDir = '';
let lastOutputDir = '';

// 支持的扩展名（含网易云 NCM 与 QQ 音乐 QMC 系列）
const ALL_EXTS = 'flac|wav|ape|m4a|aac|ogg|opus|wma|mp3|ncm|mflac|mflac0|mflac1|mflach|mgg|mgg0|mgg1|mggl|mmp4|qmc0|qmc2|qmc3|qmcflac|qmcogg';

// 高级面板展开/收起
advToggle.onclick = () => {
  const open = advBody.style.display === 'none';
  advBody.style.display = open ? '' : 'none';
  advArrow.textContent = open ? '收起 ▴' : '展开 ▾';
};

// 检测 QQ 音乐状态
async function loadQQMusicStatus() {
  try {
    const r = await fetch('/api/qqmusic-status');
    const d = await r.json();
    if (d.qqMusicInstalled) {
      qqStatus.innerHTML = `✅ 检测到本机 QQ 音乐（账号 ${d.uin}）。转换新版 mflac/mgg 时会自动读取凭据并获取密钥（QQ 音乐需处于登录状态）。`;
    } else {
      qqStatus.innerHTML = `⚠️ 本机未检测到 QQ 音乐。新版 mflac/mgg <b>必须要有 ekey 才能解密</b>：请在下方手动粘贴 ekey，或安装并登录 QQ 音乐后重试，或用旧版 QQ 音乐（≤19.51）重新下载。`;
      advBody.style.display = '';
      advArrow.textContent = '收起 ▴';
    }
  } catch (e) {
    qqStatus.textContent = '无法检测 QQ 音乐状态';
  }
}

function setStatus(text) {
  statusEl.textContent = text;
}

function addFiles(newFiles) {
  const re = new RegExp('\\.(' + ALL_EXTS + ')$', 'i');
  const list = Array.from(newFiles).filter(f => re.test(f.name));
  const rejected = Array.from(newFiles).length - list.length;
  for (const f of list) files.push({ file: f, progress: 0, status: '等待', done: false, success: false });
  renderList();
  if (rejected > 0) setStatus(`已忽略 ${rejected} 个不支持的文件`);
  else setStatus(`已添加 ${list.length} 个文件，共 ${files.length} 个`);
}

function removeFile(index) {
  if (converting) return;
  files.splice(index, 1);
  renderList();
  if (files.length === 0) setStatus('就绪');
}

function renderList() {
  fileCount.textContent = files.length;
  const totalMB = files.reduce((s, x) => s + x.file.size, 0) / 1024 / 1024;
  fileSum.textContent = `共 ${totalMB.toFixed(1)} MB`;
  convertBtn.disabled = files.length === 0 || converting;
  if (files.length > 0) {
    fileListCard.style.display = '';
    fileList.innerHTML = '';
    files.forEach((entry, i) => {
      const li = document.createElement('li');
      li.className = 'file-row';
      entry.li = li;

      const bar = document.createElement('div');
      bar.className = 'row-bar';
      entry.bar = bar;

      const statusBadge = document.createElement('span');
      statusBadge.className = 'row-status';
      statusBadge.textContent = '等待';
      entry.statusEl = statusBadge;

      const fname = document.createElement('span');
      fname.className = 'fname';
      fname.textContent = entry.file.name;

      const fsize = document.createElement('span');
      fsize.className = 'fsize';
      fsize.textContent = (entry.file.size / 1024 / 1024).toFixed(1) + ' MB';

      const rm = document.createElement('button');
      rm.className = 'btn mini ghost';
      rm.textContent = '✕';
      rm.title = '移除';
      rm.onclick = () => removeFile(i);
      entry.rmBtn = rm;

      li.appendChild(bar);
      li.appendChild(fname);
      li.appendChild(fsize);
      li.appendChild(statusBadge);
      li.appendChild(rm);
      fileList.appendChild(li);
    });
  } else {
    fileListCard.style.display = 'none';
  }
}

function setRowProgress(entry, pct, status, cls) {
  entry.progress = pct;
  if (entry.bar) entry.bar.style.width = pct + '%';
  if (entry.bar) entry.bar.className = 'row-bar' + (cls ? ' ' + cls : '');
  if (entry.statusEl) {
    entry.statusEl.textContent = status;
    entry.statusEl.className = 'row-status' + (cls ? ' ' + cls : '');
  }
}

function escapeHtml(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// 打开资源管理器
async function openFolder(path) {
  try {
    await fetch('/api/open-folder', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path }),
    });
  } catch (e) {
    setStatus('打开文件夹失败');
  }
}

// ===== 选择输出文件夹（系统原生对话框） =====
browseBtn.onclick = async () => {
  browseBtn.disabled = true;
  setStatus('请在弹出的系统窗口中选择文件夹...');
  try {
    const resp = await fetch('/api/pick-folder', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ startPath: currentOutputDir || '' }),
    });
    const data = await resp.json();
    if (data.success && data.path) {
      currentOutputDir = data.path;
      const opt = document.createElement('option');
      opt.value = data.path;
      opt.textContent = '已选: ' + data.path;
      outputDirSel.innerHTML = '';
      outputDirSel.appendChild(opt);
      outputDirSel.value = data.path;
      customDirRow.style.display = 'none';
      setStatus(`输出文件夹：${data.path}`);
    } else if (data.canceled) {
      setStatus('已取消选择文件夹');
    } else {
      setStatus('选择失败: ' + (data.error || '未知错误'));
    }
  } catch (e) {
    setStatus('选择文件夹请求失败');
  }
  browseBtn.disabled = false;
};

customDirBtn.onclick = () => {
  customDirRow.style.display = customDirRow.style.display === 'none' ? '' : 'none';
  if (customDirRow.style.display !== 'none') customDirInput.focus();
};

useCustomDirBtn.onclick = () => {
  const p = customDirInput.value.trim();
  if (!p) { setStatus('请输入文件夹路径'); return; }
  currentOutputDir = p;
  outputDirSel.value = '';
  customDirRow.style.display = 'none';
  setStatus(`输出文件夹：${p}`);
};

// 加载输出文件夹候选
async function loadFolders() {
  try {
    const resp = await fetch('/api/folders');
    const data = await resp.json();
    outputDirSel.innerHTML = '';
    let defaultPath = '';
    for (const f of data.folders) {
      const opt = document.createElement('option');
      opt.value = f.path;
      opt.textContent = `${f.label}${f.exists ? '' : '（不存在）'}`;
      opt.disabled = !f.exists;
      outputDirSel.appendChild(opt);
      if (f.label.includes('项目默认') || f.exists) defaultPath = f.path;
    }
    outputDirSel.value = defaultPath || data.folders[0].path;
    currentOutputDir = outputDirSel.value;
  } catch (e) {
    setStatus('加载文件夹列表失败');
  }
}

outputDirSel.onchange = () => {
  currentOutputDir = outputDirSel.value;
  customDirRow.style.display = 'none';
};

pickBtn.onclick = () => fileInput.click();
fileInput.onchange = () => { addFiles(fileInput.files); fileInput.value = ''; };

['dragover', 'dragenter'].forEach(ev => dropZone.addEventListener(ev, e => {
  e.preventDefault();
  dropZone.classList.add('dragging');
}));
['dragleave', 'drop'].forEach(ev => dropZone.addEventListener(ev, e => {
  e.preventDefault();
  dropZone.classList.remove('dragging');
}));
dropZone.addEventListener('drop', e => addFiles(e.dataTransfer.files));

clearBtn.onclick = () => {
  if (converting) return;
  files = [];
  renderList();
  lastOutputDir = '';
  setStatus('已清空');
};

// 单个文件上传并转换（带上传进度）
function uploadOne(entry, bitrate, outputDir) {
  return new Promise((resolve) => {
    const fd = new FormData();
    fd.append('bitrate', bitrate);
    fd.append('outputDir', outputDir);
    const ek = ekeyInput ? ekeyInput.value.trim() : '';
    if (ek) fd.append('ekey', ek);
    fd.append('audio', entry.file);

    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/convert');
    setRowProgress(entry, 5, '上传中 0%', 'uploading');

    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) {
        const pct = Math.round(5 + 80 * (e.loaded / e.total));
        setRowProgress(entry, pct, `上传中 ${Math.round(e.loaded / e.total * 100)}%`, 'uploading');
      }
    };
    xhr.onload = () => {
      try {
        const data = JSON.parse(xhr.responseText);
        if (data.success) {
          entry.done = true;
          entry.success = true;
          setRowProgress(entry, 100, '✅ 完成', 'done');
          if (entry.rmBtn) entry.rmBtn.style.display = 'none';
          // 行内显示下载链接
          const dl = document.createElement('a');
          dl.className = 'btn mini primary row-dl';
          dl.href = data.downloadUrl;
          dl.textContent = '下载';
          entry.li.appendChild(dl);
          lastOutputDir = data.outputDir || lastOutputDir;
        } else {
          entry.done = true;
          const shortErr = data.needEkey ? '需要密钥' : '失败';
          setRowProgress(entry, 100, '❌ ' + shortErr, 'fail');
          if (entry.rmBtn) entry.rmBtn.style.display = 'none';
          // 把完整错误信息挂到行上（鼠标悬停可看）
          if (data.error) entry.li.title = String(data.error);
          // 需要密钥时展开高级面板并给出详细指引
          if (data.needEkey) {
            advBody.style.display = '';
            advArrow.textContent = '收起 ▴';
            setStatus('该 QQ 音乐文件需要密钥：请查看上方「QQ 音乐密钥设置」，粘贴 ekey 后重新转换');
            console.warn('需要 ekey:', data.error);
          } else {
            setStatus('转换失败：' + String(data.error || '未知错误').split('\n')[0] + '（悬停该行可看详情）');
          }
        }
      } catch (e) {
        entry.done = true;
        setRowProgress(entry, 100, '❌ 响应错误', 'fail');
        setStatus('服务器返回了无法解析的内容，请查看工具窗口日志');
      }
      resolve();
    };
    // 连接层面失败：先判断服务器是否还活着，给出可操作的提示
    xhr.onerror = async () => {
      entry.done = true;
      let alive = false;
      try {
        const h = await fetch('/api/health', { cache: 'no-store' });
        alive = h.ok;
      } catch (e) { alive = false; }
      if (alive) {
        setRowProgress(entry, 100, '❌ 上传中断', 'fail');
        setStatus('上传中断：请重试；若文件很大，请检查磁盘剩余空间');
      } else {
        setRowProgress(entry, 100, '❌ 服务未响应', 'fail');
        setStatus('无法连接转换服务：请确认工具窗口仍在运行；如果是从别的设备访问，请在该设备上用 http://127.0.0.1:3088 打开');
      }
      resolve();
    };
    xhr.send(fd);
  });
}

// 开始转换：并发 4 个，每个文件独立进度
convertBtn.onclick = async () => {
  if (files.length === 0 || converting) return;
  converting = true;
  convertBtn.disabled = true;
  clearBtn.disabled = true;
  files.forEach(entry => { entry.done = false; entry.success = false; setRowProgress(entry, 0, '等待', ''); });

  const bitrate = bitrateSel.value;
  const outputDir = currentOutputDir;
  const total = files.length;
  let doneCount = 0;

  const queue = files.slice();
  const CONCURRENCY = 4;
  const workers = [];
  for (let w = 0; w < CONCURRENCY; w++) {
    workers.push((async () => {
      while (queue.length > 0) {
        const entry = queue.shift();
        setRowProgress(entry, 2, '排队中', 'uploading');
        await uploadOne(entry, bitrate, outputDir);
        doneCount++;
        const okCount = files.filter(x => x.done && x.success).length;
        setStatus(`转换中 ${doneCount}/${total}（成功 ${okCount}）...`);
      }
    })());
  }
  await Promise.all(workers);

  const okCount = files.filter(x => x.success).length;
  const failCount = files.filter(x => x.done && !x.success).length;
  setStatus(`完成：成功 ${okCount} 个，失败 ${failCount} 个`);
  if (lastOutputDir) {
    setStatus(`完成：成功 ${okCount} 个，失败 ${failCount} 个 | 📁 ${lastOutputDir}（打开文件夹）`);
  }
  converting = false;
  clearBtn.disabled = false;
  convertBtn.disabled = files.length === 0;
  if (lastOutputDir) {
    // 状态栏点击打开文件夹
    const openBtn = document.createElement('button');
    openBtn.className = 'btn primary mini footer-open';
    openBtn.textContent = '打开文件夹';
    openBtn.onclick = () => openFolder(lastOutputDir);
    statusEl.innerHTML = `完成：成功 ${okCount} 个，失败 ${failCount} 个 | 📁 ${escapeHtml(lastOutputDir)} `;
    statusEl.appendChild(openBtn);
  }
};

// 检查服务器健康
fetch('/api/health').then(r => r.json()).then(d => {
  if (d.ok) setStatus(`就绪（ffmpeg 就绪）`);
  else setStatus('警告：ffmpeg 不可用');
}).catch(() => setStatus('无法连接服务器'));

loadFolders();
loadQQMusicStatus();

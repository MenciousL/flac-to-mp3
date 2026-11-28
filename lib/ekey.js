// QQ 音乐 ekey 获取模块
// Windows 上：uin 来自配置文件，authst 需从运行中的 QQMusic.exe 进程内存中读取
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFile } = require('child_process');

// ============================================================
// 1. 读取 UIN（配置文件，纯文本）
// ============================================================
function readQQMusicUin() {
  const candidates = [
    path.join(process.env.APPDATA || '', 'Tencent', 'QQMusic', 'QQMusicServiceConfig.ini'),
    path.join(process.env.LOCALAPPDATA || '', 'Tencent', 'QQMusic', 'QQMusicServiceConfig.ini'),
  ];
  for (const p of candidates) {
    try {
      if (!fs.existsSync(p)) continue;
      const txt = fs.readFileSync(p, 'utf8');
      const m = txt.match(/^\s*Uin\s*=\s*(\d+)/mi);
      if (m) return m[1];
    } catch (e) { /* 忽略 */ }
  }
  return null;
}

// ============================================================
// 2. 从 QQMusic.exe 进程内存扫描 authst（PowerShell + Win32 API）
// ============================================================
const SCAN_SCRIPT = `
$ErrorActionPreference = 'Stop'
$src = @"
using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Collections.Generic;

public class MemScan {
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern IntPtr OpenProcess(int access, bool inherit, int pid);
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern bool CloseHandle(IntPtr h);
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern bool ReadProcessMemory(IntPtr h, IntPtr addr, byte[] buf, int size, out IntPtr read);
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern IntPtr VirtualQueryEx(IntPtr h, IntPtr addr, out MEMORY_BASIC_INFORMATION mbi, IntPtr len);
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern IntPtr GetCurrentProcess();

    // Windows 10 1803+ 的 MEMORY_BASIC_INFORMATION 含 PartitionId
    [StructLayout(LayoutKind.Sequential)]
    public struct MEMORY_BASIC_INFORMATION {
        public IntPtr BaseAddress;
        public IntPtr AllocationBase;
        public uint AllocationProtect;
        public ushort PartitionId;
        public IntPtr RegionSize;
        public uint State;
        public uint Protect;
        public uint Type;
    }

    const int PROCESS_QUERY_INFORMATION = 0x0400;
    const int PROCESS_VM_READ = 0x0010;
    const uint MEM_COMMIT = 0x1000;

    public static string Scan(int pid, string pattern) {
        IntPtr h = OpenProcess(PROCESS_QUERY_INFORMATION | PROCESS_VM_READ, false, pid);
        if (h == IntPtr.Zero) return null;
        try {
            byte[] pat = Encoding.UTF8.GetBytes(pattern);
            IntPtr addr = IntPtr.Zero;
            MEMORY_BASIC_INFORMATION mbi;
            int mbiSize = Marshal.SizeOf(typeof(MEMORY_BASIC_INFORMATION));
            long maxAddr = 0x7FFFFFFF0000L;
            int chunk = 1024 * 1024;
            byte[] buf = new byte[chunk + pat.Length];
            int scanned = 0;

            while (addr.ToInt64() < maxAddr && scanned < 600) {
                if (VirtualQueryEx(h, addr, out mbi, (IntPtr)mbiSize) == IntPtr.Zero) break;
                long regionSize = mbi.RegionSize.ToInt64();
                if (regionSize <= 0) break;
                scanned++;

                // 跳过不可读区域（PAGE_NOACCESS=0x01, PAGE_GUARD=0x100）
                if (mbi.State == MEM_COMMIT && mbi.Protect != 0x01 && (mbi.Protect & 0x100) == 0) {
                    long pos = 0;
                    while (pos < regionSize) {
                        int toRead = (int)Math.Min((long)chunk, regionSize - pos);
                        IntPtr read;
                        IntPtr cur = (IntPtr)(addr.ToInt64() + pos);
                        if (ReadProcessMemory(h, cur, buf, toRead, out read)) {
                            int got = read.ToInt32();
                            for (int i = 0; i + pat.Length <= got; i++) {
                                bool ok = true;
                                for (int k = 0; k < pat.Length; k++) {
                                    if (buf[i + k] != pat[k]) { ok = false; break; }
                                }
                                if (ok) {
                                    // 解析 JSON 形式的值：允许冒号两侧有空格
                                    // pattern 形如 "\"authst\""，其后应为  : "value"
                                    int p = i + pat.Length;
                                    while (p < got && (buf[p] == 0x20 || buf[p] == 0x09)) p++;
                                    if (p < got && buf[p] == 0x3A) {  // ':'
                                        p++;
                                        while (p < got && (buf[p] == 0x20 || buf[p] == 0x09)) p++;
                                        if (p < got && buf[p] == 0x22) {  // '"'
                                            p++;
                                            int end = p;
                                            while (end < got && buf[end] != 0x22 && buf[end] != 0 && (end - p) < 1024) end++;
                                            if (end - p >= 20) {
                                                return Encoding.UTF8.GetString(buf, p, end - p);
                                            }
                                        }
                                    }
                                }
                            }
                        }
                        pos += toRead;
                    }
                }
                addr = (IntPtr)(addr.ToInt64() + regionSize);
            }
            return null;
        } finally {
            CloseHandle(h);
        }
    }
}
"@

Add-Type -TypeDefinition $src -Language CSharp

$procs = Get-Process -Name 'QQMusic' -ErrorAction SilentlyContinue
if (-not $procs) {
  Write-Output '{"error":"QQMUSIC_NOT_RUNNING"}'
  exit 0
}

foreach ($p in $procs) {
  try {
    # 匹配 JSON 键名（兼容 "authst":"x" 与 "authst" : "x" 两种写法）
    $token = [MemScan]::Scan($p.Id, '"authst"')
    if (-not $token) {
      # 退而求其次：cookie 形式 qm_keyst=<token>
      $token = [MemScan]::Scan($p.Id, 'qm_keyst=')
      if ($token) {
        $c = $token.IndexOf(';')
        if ($c -gt 0) { $token = $token.Substring(0, $c) }
      }
    }
    if ($token) {
      $out = @{ authst = $token; pid = $p.Id }
      Write-Output ($out | ConvertTo-Json -Compress)
      exit 0
    }
  } catch { }
}
Write-Output '{"error":"AUTHST_NOT_FOUND"}'
`;

function scanAuthstFromMemory() {
  return new Promise((resolve) => {
    const tmp = path.join(os.tmpdir(), 'qmc-scan-authst-' + Date.now() + '.ps1');
    try {
      fs.writeFileSync(tmp, '\ufeff' + SCAN_SCRIPT, 'utf8');
    } catch (e) {
      return resolve({ error: 'WRITE_FAILED', detail: e.message });
    }
    execFile('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', tmp],
      { timeout: 60000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout) => {
        try { fs.unlinkSync(tmp); } catch (e) {}
        const out = String(stdout || '').trim();
        if (!out) return resolve({ error: 'NO_OUTPUT', detail: err ? err.message : '' });
        try {
          const j = JSON.parse(out.split('\n').pop().trim());
          return resolve(j);
        } catch (e) {
          return resolve({ error: 'PARSE_FAILED', detail: out.slice(0, 200) });
        }
      });
  });
}

// ============================================================
// 3. 调用 QQ 音乐 API 获取 ekey
// ============================================================
async function fetchEkeyFromApi({ filename, songmid, uin, authst, platform = '27' }) {
  const body = {
    comm: {
      authst: authst || '',
      ct: '19',
      cv: '1859',
      v: '1859',
      uin: uin || '0',
      format: 'json',
      tmeLoginType: '3',
    },
    req_1: {
      module: 'music.vkey.GetEVkey',
      method: 'CgiGetEVkey',
      param: {
        filename: [filename],
        guid: '10000',
        songmid: [songmid],
        songtype: [1],
        uin: uin || '0',
        loginflag: 1,
        platform: String(platform),
        ctx: 1,
      },
    },
  };

  let resp, j;
  try {
    resp = await fetch('https://u.y.qq.com/cgi-bin/musicu.fcg', {
      method: 'POST',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) QQMusic/22.51',
        'Content-Type': 'application/json',
        'Referer': 'https://y.qq.com/',
      },
      body: JSON.stringify(body),
    });
  } catch (e) {
    return {
      success: false,
      error: 'NETWORK_ERROR',
      message: '无法连接 QQ 音乐服务器（网络不通或被拦截）。请检查这台电脑能否正常上网，或改用方案 C（旧版 QQ 音乐下载后离线转换）。',
    };
  }

  if (!resp.ok) {
    return { success: false, error: 'HTTP_' + resp.status, message: 'QQ 音乐服务器返回 HTTP ' + resp.status };
  }

  try {
    j = await resp.json();
  } catch (e) {
    return { success: false, error: 'BAD_JSON', message: 'QQ 音乐服务器返回了无法解析的内容' };
  }

  const info = j && j.req_1 && j.req_1.data && j.req_1.data.midurlinfo && j.req_1.data.midurlinfo[0];
  if (!info) {
    return { success: false, error: 'API_FORMAT', message: 'API 返回格式异常', raw: JSON.stringify(j).slice(0, 300) };
  }
  if (!info.ekey) {
    const tips = info.result === 104003
      ? '无访问权限：该账号需要是 VIP 且已登录（游客或非会员无法获取加密资源密钥）。请确认 QQ 音乐已用它登录，并且这个账号有权播放这首歌。'
      : (info.result === 104005 ? '请求参数有误或登录凭据已过期，请在 QQ 音乐里重新登录后重试' : '服务器未返回密钥');
    return { success: false, error: tips, result: info.result, tips: info.tips || '' };
  }
  return { success: true, ekey: info.ekey, expiration: j.req_1.data.expiration };
}

// ============================================================
// 4. 编排：为 musicex 文件获取 ekey（带缓存）
// ============================================================
const ekeyCache = new Map(); // key: filename → { ekey, time }

async function acquireEkey({ filename, songmid, manualAuthst, manualUin, logger }) {
  const log = logger || (() => {});
  const cacheKey = filename;
  const cached = ekeyCache.get(cacheKey);
  if (cached && Date.now() - cached.time < 20 * 60 * 60 * 1000) {
    log('使用缓存的 ekey');
    return { success: true, ekey: cached.ekey, source: 'cache' };
  }

  let uin = manualUin || readQQMusicUin();
  let authst = manualAuthst || null;
  let source = manualAuthst ? 'manual' : null;

  if (!uin) {
    return {
      success: false,
      error: 'QQMUSIC_NOT_INSTALLED',
      message: '未找到 QQ 音乐配置文件，无法自动获取密钥。请手动填写 ekey，或在装有 QQ 音乐（已登录）的电脑上运行本工具。',
    };
  }

  if (!authst) {
    log('正在从 QQMusic.exe 进程读取登录凭据...');
    const scanned = await scanAuthstFromMemory();
    if (scanned.authst) {
      authst = scanned.authst;
      source = 'process-memory';
      log('已获取登录凭据 (pid=' + scanned.pid + ')');
    } else {
      const why = scanned.error === 'QQMUSIC_NOT_RUNNING'
        ? 'QQ 音乐未运行，请先启动并登录 QQ 音乐后重试'
        : '无法从进程内存读取登录凭据，请确认 QQ 音乐已登录';
      return { success: false, error: scanned.error || 'AUTHST_FAILED', message: why, uin };
    }
  }

  log('正在向 QQ 音乐服务器请求解密密钥...');
  const r = await fetchEkeyFromApi({ filename, songmid, uin, authst });
  if (r.success) {
    ekeyCache.set(cacheKey, { ekey: r.ekey, time: Date.now() });
    return { success: true, ekey: r.ekey, source };
  }
  return { success: false, error: r.error, result: r.result, message: r.message || r.error };
}

function credentialStatus() {
  const uin = readQQMusicUin();
  return {
    qqMusicInstalled: !!uin,
    uin: uin || null,
    platform: '27',
  };
}

module.exports = {
  readQQMusicUin,
  scanAuthstFromMemory,
  fetchEkeyFromApi,
  acquireEkey,
  credentialStatus,
};

# 音频转换工具（NCM / MFLAC → MP3）

一个跑在自己电脑上的音频转换小工具：把网易云音乐的 `.ncm`、QQ 音乐的 `.mflac / .mgg / .qmc*` 以及常见的无损格式（FLAC / WAV / APE / M4A …）统一转成 MP3。

自带网页界面（拖拽、批量、进度、选输出目录）和命令行批量模式，全部在本机完成，音频不会上传到任何第三方服务器。

> ⚠️ 仅用于转换你**自己合法获得**的音乐文件（例如本机客户端下载、你已付费购买的内容）。详见文末[免责声明](#免责声明)。

---

## 功能特性

- **网页拖拽批量转换**：一次拖入多个文件，4 路并发，逐文件进度条与失败原因提示
- **自动解密**：网易云 NCM、QQ 音乐 QMC1（qmc0/3/flac/ogg）、QMC2（mflac/mgg，含 QTag / V1 / musicex 三种尾部格式）
- **码率可选**：320 / 256 / 192 / 128 kbps（libmp3lame）
- **输出目录可控**：系统原生文件夹选择框、自定义绝对路径（不存在自动创建）、转换完成后一键在资源管理器打开
- **只为本机服务**：只监听 `127.0.0.1`，不触发 Windows 防火墙弹窗；端口被占用时自动顺延
- **命令行批量模式**：适合一次处理整个音乐文件夹
- **算法有测试**：`npm test` 用上游 Rust 实现的官方测试向量校验 QMC 解密逻辑

## 支持格式

| 输入 | 说明 | 需要密钥？ |
| --- | --- | --- |
| `.flac` `.wav` `.ape` `.m4a` `.aac` `.ogg` `.opus` `.wma` `.mp3` | 普通音频，直接转码 | 否 |
| `.ncm` | 网易云音乐加密格式 | 否（密钥在文件内） |
| `.qmc0` `.qmc2` `.qmc3` `.qmcflac` `.qmcogg` | QQ 音乐 QMC1 | 否（固定掩码表） |
| `.mflac` `.mflac0/1/h` `.mgg` `.mgg0/1/l` `.mmp4` | QQ 音乐 QMC2，**旧版客户端**（≤19.51）下载，密钥在文件尾 | 否 |
| 同上，**新版客户端**（≥19.57）下载 | musicex 格式，密钥不在文件里 | **是**，见下文 |

输出统一为 MP3，文件名沿用原文件名（保留中文、空格、`&`、括号等字符，仅替换 Windows 非法字符）。

## 环境要求

- Windows 10 / 11（依赖 PowerShell、`explorer.exe`；进程内存读取仅 Windows 可用）
- Node.js ≥ 18
- ffmpeg（见下方获取方式）

## 快速开始

### 方式一：双击启动（推荐给普通用户）

双击 `start.bat`，脚本会自动完成：检查 Node.js → 安装依赖 → 下载 ffmpeg → 启动服务并打开浏览器。

### 方式二：命令行

```bash
npm install
npm run fetch-ffmpeg   # 下载 ffmpeg 到 bin/（约 80 MB，仅首次）
npm start              # 打开 http://127.0.0.1:3088
```

### ffmpeg 的三种来源

程序按以下顺序查找，任一满足即可：

1. 环境变量 `FFMPEG_PATH` 指向的可执行文件
2. `bin/ffmpeg.exe`（`npm run fetch-ffmpeg` 会放到这里）
3. 系统 `PATH` 里的 `ffmpeg`

详见 [`bin/README.md`](bin/README.md)。

## 使用

### 网页界面

1. 打开 `http://127.0.0.1:3088`
2. 拖入文件（或点「选择文件」），可多选
3. 选码率、选输出文件夹（不选则输出到项目的 `output/`）
4. 点「开始转换」，完成后每行右侧出现「下载」，底部状态栏可一键打开输出目录

### 命令行批量

```bash
node batch-convert.js <源目录> [输出目录] [码率] [ekey]
```

```bash
# 把整个 vip 下载目录转成 320k MP3，输出到 <源目录>/MP3
node batch-convert.js "D:\Music\VipSongsDownload"

# 指定输出目录和码率
node batch-convert.js "D:\Music\VipSongsDownload" "D:\Music\MP3" 192k
```

## 关于新版 mflac 的密钥（ekey）

QQ 音乐新版客户端（≥19.57）下载的 `.mflac/.mgg` 使用 musicex 格式，**密钥不在文件里**，必须向腾讯服务器换取。三种方案：

**A. 自动获取（推荐）**
在本机启动并登录 QQ 音乐客户端（需保持运行），工具会：

1. 从 `%APPDATA%\Tencent\QQMusic\QQMusicServiceConfig.ini` 读取 UIN
2. 从运行中的 `QQMusic.exe` 进程内存里扫描 `authst` 凭据（PowerShell + Win32 `ReadProcessMemory`）
3. 调用 `u.y.qq.com` 的 `music.vkey.GetEVkey` 接口换取 ekey

> 该接口要求账号已登录且为 VIP，且对歌曲有播放权限；否则返回 `104003 无访问权限`。这是服务端的限制，工具无法绕过。

**B. 手动填写**
在网页「QQ 音乐密钥设置」里粘贴 ekey（Base64）。

**C. 换旧版客户端**
用 QQ 音乐 ≤19.51 重新下载歌曲，密钥会写进文件尾部（QTag/V1 格式），之后可完全离线转换。

密钥获取成功后会缓存 20 小时，同一文件重复转换不会再次请求。

## 配置

| 环境变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `3088` | 监听端口（被占用时自动 +1 顺延，最多尝试 20 次） |
| `BIND_HOST` | `127.0.0.1` | 监听地址 |
| `AUTO_OPEN` | 未设置 | 设为 `1` 时启动后自动打开浏览器 |
| `FFMPEG_PATH` | — | 指定 ffmpeg 可执行文件路径 |

## HTTP 接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `POST` | `/api/convert` | 单文件转换，`multipart/form-data`：`audio`(文件) `bitrate` `outputDir` `ekey` |
| `POST` | `/api/convert-batch` | 多文件转换，字段 `audio` 可重复（最多 50 个） |
| `GET` | `/api/download/:name?dir=` | 下载输出文件 |
| `GET` | `/api/folders` | 预置输出文件夹候选 |
| `GET` | `/api/browse?path=` | 浏览目录（空 `path` 返回盘符列表） |
| `POST` | `/api/pick-folder` | 弹出系统文件夹选择框 |
| `POST` | `/api/open-folder` | 在资源管理器中打开路径 |
| `POST` | `/api/clean` | 清空 `output/` 目录 |
| `GET` | `/api/health` | 健康检查，返回 ffmpeg 路径与可用性 |
| `GET` | `/api/qqmusic-status` | 检测本机 QQ 音乐安装/账号状态 |

## 目录结构

```
.
├── server.js              # Express 服务：上传、解密、转码、下载、系统对话框
├── batch-convert.js       # 命令行批量转换
├── lib/
│   ├── ncm.js             # 网易云 NCM 解密
│   ├── qmc.js             # QQ 音乐 QMC1/QMC2 解密（TC-TEA、Map/RC4 密码）
│   └── ekey.js            # QQ 音乐 ekey 获取（配置读取 + 进程内存扫描 + API）
├── public/                # 网页前端（原生 JS，无构建步骤）
│   ├── index.html
│   ├── app.js
│   └── style.css
├── scripts/
│   └── fetch-ffmpeg.js    # 下载 ffmpeg 到 bin/
├── test/
│   └── test-qmc.js        # QMC 算法测试（官方测试向量）
├── build-src/             # 逆向参考实现与打包脚本（Rust 源码、exe 启动器、图标生成）
├── bin/                   # 放 ffmpeg.exe（不入库）
├── uploads/               # 运行期临时文件（不入库）
└── output/                # 默认输出目录（不入库）
```

## 测试

```bash
npm test
```

校验 `simple_make_key`、`derive_tea_key`、TC-TEA 加解密、`parse_ekey`、QMC2 Map/RC4 密码、QMC1 掩码表等，测试向量取自上游 Rust 实现。若仓库根目录下存在 `.mflac` 样本，还会额外打印其尾部格式识别结果。

## 已知限制

- **仅 Windows**：依赖 PowerShell 读取进程内存、`explorer.exe`、`wmic`（取盘符）。
- **musicex 必须联网**：没有 ekey 就无法离线解密；且受账号 VIP/版权限制。
- **NCM 元数据**：部分 `.ncm` 的 metadata 块解析会失败（日志提示 `metadata 解析失败`），仅影响读写歌曲标签，**音频解密与转码不受影响**。
- **内存占用**：解密在内存中完成，单个文件上限 2 GB，超大文件请留意内存。
- **版权提示**：转换结果的可用范围取决于你对源文件的合法权利。

## 免责声明

本项目仅供学习文件格式与音频编码技术、以及**个人备份自己已合法获得的音乐**之用。

- 不提供、不托管、不传播任何音乐资源；
- 不用于绕过付费墙、会员权益或任何形式的版权保护；`104003` 等鉴权失败不会被绕过；
- 请遵守你所在地区的法律以及网易云音乐、QQ 音乐的服务条款；
- 使用本工具产生的一切后果由使用者自行承担，作者不承担任何责任。

## 致谢

- NCM 格式与解密流程参考 `ncmdump` / `uniNCM` 等开源实现的公开文档
- QMC2 算法参考 [ownlight6/qmc-decoder](https://github.com/ownlight6/qmc-decoder)（Rust）
- TC-TEA 参考 [jixunmoe/tc_tea](https://github.com/jixunmoe/tc_tea)（见 `build-src/`）
- 转码依赖 [FFmpeg](https://ffmpeg.org/)

## License

[MIT](LICENSE)

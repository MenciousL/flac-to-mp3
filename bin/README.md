# bin/

本目录用于存放 ffmpeg 可执行文件。**仓库里不包含二进制**（体积大，约 80 MB），需要自行准备：

```bash
npm run fetch-ffmpeg
```

脚本会自动从 [BtbN/FFmpeg-Builds](https://github.com/BtbN/FFmpeg-Builds/releases) 下载 Windows x64 版并解压出 `ffmpeg.exe` 放到这里。

## 其它获取方式

1. **手动下载**：下载任意 Windows 版 ffmpeg 压缩包，把 `bin/ffmpeg.exe` 复制到本目录。
2. **系统安装**：用 `winget install ffmpeg` 或 [gyan.dev](https://www.gyan.dev/ffmpeg/builds/) 安装后加入 `PATH`，程序会自动回退到系统 ffmpeg。
3. **自定义路径**：设置环境变量 `FFMPEG_PATH` 指向 `ffmpeg.exe` 的绝对路径。

查找顺序：`FFMPEG_PATH` → `bin/ffmpeg.exe` → `node_modules/ffmpeg-static/ffmpeg.exe` → 系统 `PATH`。

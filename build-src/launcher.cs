// 音频转换工具 - 启动器
// 双击启动后端服务（无控制台窗口），自动打开浏览器，并常驻系统托盘图标
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Threading;
using System.Windows.Forms;

static class Launcher
{
    static Process serverProc;
    static NotifyIcon tray;
    static string appDir;
    static string baseUrl;

    [STAThread]
    static void Main()
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);

        appDir = AppDomain.CurrentDomain.BaseDirectory;

        string nodeExe = Path.Combine(appDir, "runtime", "node.exe");
        string serverJs = Path.Combine(appDir, "server.js");

        if (!File.Exists(nodeExe))
        {
            MessageBox.Show("缺少运行环境文件：\n" + nodeExe +
                "\n\n请确认解压完整（runtime 文件夹必须存在）。",
                "音频转换工具 - 启动失败", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return;
        }
        if (!File.Exists(serverJs))
        {
            MessageBox.Show("缺少文件：" + serverJs, "音频转换工具 - 启动失败",
                MessageBoxButtons.OK, MessageBoxIcon.Error);
            return;
        }

        try
        {
            KillLeftoverServer();
            StartServer(nodeExe, serverJs);
        }
        catch (Exception ex)
        {
            MessageBox.Show("启动失败：" + ex.Message, "音频转换工具",
                MessageBoxButtons.OK, MessageBoxIcon.Error);
            return;
        }

        int port = WaitForServer(25);
        if (port <= 0)
        {
            MessageBox.Show(
                "服务启动超时。\n\n" +
                "可能原因与解决办法：\n" +
                "1. 杀毒软件拦截：请把本文件夹加入白名单/信任区\n" +
                "2. 若弹出「Windows 安全警报」窗口，点击「取消」即可，\n" +
                "   本工具只在本机内部通信，不需要放行外网访问\n" +
                "3. 也可双击「启动转换工具.bat」启动，能看到详细错误信息",
                "音频转换工具", MessageBoxButtons.OK, MessageBoxIcon.Warning);
        }
        else
        {
            baseUrl = "http://127.0.0.1:" + port;
            TryOpenBrowser(baseUrl);
        }

        SetupTray();
        Application.Run();
        Cleanup();
    }

    // 清理上次被强制结束留下的服务进程（避免重复实例）
    static void KillLeftoverServer()
    {
        try
        {
            string pidFile = Path.Combine(appDir, ".pid");
            if (!File.Exists(pidFile)) return;
            string txt = File.ReadAllText(pidFile).Trim();
            int pid;
            if (!int.TryParse(txt, out pid) || pid <= 0) return;
            try
            {
                Process old = Process.GetProcessById(pid);
                if (old != null && !old.HasExited)
                {
                    string name = old.ProcessName.ToLower();
                    if (name == "node")
                    {
                        old.Kill();
                        old.WaitForExit(3000);
                    }
                }
            }
            catch { }
            try { File.Delete(pidFile); } catch { }
        }
        catch { }
    }

    static void StartServer(string nodeExe, string serverJs)
    {
        ProcessStartInfo psi = new ProcessStartInfo();
        psi.FileName = nodeExe;
        psi.Arguments = "\"" + serverJs + "\"";
        psi.WorkingDirectory = appDir;
        psi.UseShellExecute = false;
        psi.CreateNoWindow = true;
        psi.EnvironmentVariables["AUTO_OPEN"] = "0"; // 由启动器负责打开浏览器

        serverProc = Process.Start(psi);
    }

    static int WaitForServer(int timeoutSec)
    {
        string portFile = Path.Combine(appDir, ".port");
        int basePort = 3088;
        DateTime deadline = DateTime.Now.AddSeconds(timeoutSec);

        while (DateTime.Now < deadline)
        {
            int port = basePort;
            try
            {
                if (File.Exists(portFile))
                {
                    string txt = File.ReadAllText(portFile).Trim();
                    int p;
                    if (int.TryParse(txt, out p) && p > 0) port = p;
                }
            }
            catch { }

            if (CheckHealth(port)) return port;
            for (int extra = 1; extra <= 8; extra++)
            {
                if (CheckHealth(port + extra)) return port + extra;
            }

            if (serverProc != null && serverProc.HasExited) return -1;
            Thread.Sleep(350);
        }
        return -1;
    }

    static bool CheckHealth(int port)
    {
        try
        {
            HttpWebRequest req = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + port + "/api/health");
            req.Timeout = 1200;
            req.Method = "GET";
            req.Proxy = null;                          // 绕过系统代理，直连本机
            req.ServicePoint.UseNagleAlgorithm = false;
            using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
            {
                if (resp.StatusCode != HttpStatusCode.OK) return false;
                using (StreamReader sr = new StreamReader(resp.GetResponseStream()))
                {
                    return sr.ReadToEnd().Contains("\"ok\":true");
                }
            }
        }
        catch { return false; }
    }

    static void TryOpenBrowser(string url)
    {
        try { Process.Start(new ProcessStartInfo(url) { UseShellExecute = true }); }
        catch { }
    }

    static void SetupTray()
    {
        tray = new NotifyIcon();
        try { tray.Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); }
        catch { tray.Icon = SystemIcons.Application; }
        tray.Text = "音频转换工具（运行中）";
        tray.Visible = true;

        ContextMenu menu = new ContextMenu();
        menu.MenuItems.Add("打开转换页面", delegate { TryOpenBrowser(baseUrl); });
        menu.MenuItems.Add("打开输出文件夹", delegate { OpenOutputFolder(); });
        menu.MenuItems.Add("-");
        menu.MenuItems.Add("退出", delegate { ExitApp(); });
        tray.ContextMenu = menu;
        tray.DoubleClick += delegate { TryOpenBrowser(baseUrl); };

        tray.BalloonTipTitle = "音频转换工具";
        tray.BalloonTipText = "服务已启动，双击托盘图标可打开转换页面。";
        try { tray.ShowBalloonTip(3000); } catch { }
    }

    static void OpenOutputFolder()
    {
        try
        {
            string outDir = Path.Combine(appDir, "output");
            if (!Directory.Exists(outDir)) Directory.CreateDirectory(outDir);
            Process.Start(new ProcessStartInfo("explorer.exe", "\"" + outDir + "\"") { UseShellExecute = true });
        }
        catch { }
    }

    static void ExitApp()
    {
        Application.Exit();
    }

    static void Cleanup()
    {
        try { if (tray != null) { tray.Visible = false; tray.Dispose(); } } catch { }
        try
        {
            if (serverProc != null && !serverProc.HasExited)
            {
                serverProc.Kill();
                serverProc.WaitForExit(3000);
            }
        }
        catch { }
        try
        {
            string pidFile = Path.Combine(appDir, ".pid");
            if (File.Exists(pidFile)) File.Delete(pidFile);
            string portFile = Path.Combine(appDir, ".port");
            if (File.Exists(portFile)) File.Delete(portFile);
        }
        catch { }
    }
}

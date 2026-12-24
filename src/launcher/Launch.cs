using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Runtime.Serialization;
using System.Runtime.Serialization.Json;
using System.Text;
using System.Threading;
using System.Windows.Forms;

[DataContract]
internal sealed class LauncherConfig {
    [DataMember(Name = "appExe")] public string AppExe { get; set; }
    [DataMember(Name = "asmDir")] public string AsmDir { get; set; }
    [DataMember(Name = "nodeExe")] public string NodeExe { get; set; }
    [DataMember(Name = "waitPorts")] public int[] WaitPorts { get; set; }
    [DataMember(Name = "autoDetectArmorPort")] public bool? AutoDetectArmorPort { get; set; }
}

internal static class Launch {
    static readonly string BaseDir = AppDomain.CurrentDomain.BaseDirectory;
    static readonly string ConfigPath = Path.Combine(BaseDir, "launcher.json");
    static readonly string LogPath = Path.Combine(BaseDir, "launcher.log");

    static void Note(string text) {
        try {
            if (File.Exists(LogPath) && new FileInfo(LogPath).Length > 262144) {
                string prev = LogPath + ".prev";
                if (File.Exists(prev)) File.Delete(prev);
                File.Move(LogPath, prev);
            }
            File.AppendAllText(LogPath, DateTime.Now.ToString("s") + " " + text + Environment.NewLine, Encoding.UTF8);
        } catch {}
    }

    static LauncherConfig LoadConfig() {
        LauncherConfig cfg = null;
        if (File.Exists(ConfigPath)) {
            using (var fs = File.OpenRead(ConfigPath)) {
                var ser = new DataContractJsonSerializer(typeof(LauncherConfig));
                cfg = ser.ReadObject(fs) as LauncherConfig;
            }
        }
        if (cfg == null) cfg = new LauncherConfig();
        if (string.IsNullOrWhiteSpace(cfg.AppExe)) {
            cfg.AppExe = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"Programs\antigravity\Antigravity.exe");
        }
        if (string.IsNullOrWhiteSpace(cfg.NodeExe)) {
            cfg.NodeExe = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), @"nodejs\node.exe");
        }
        return cfg;
    }

    static int[] EffectiveWaitPorts(LauncherConfig cfg) {
        var list = new List<int>();
        if (cfg.WaitPorts != null) {
            foreach (int p in cfg.WaitPorts) {
                if (p > 0 && p <= 65535 && !list.Contains(p)) list.Add(p);
            }
        }
        if (cfg.AutoDetectArmorPort != false) {
            string appDir = Path.GetDirectoryName(cfg.AppExe) ?? "";
            string armorBackup = Path.Combine(appDir, @"resources\app.asar.armor-orig");
            string startupLink = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Startup), "Antigravity-Armor-Proxy.lnk");
            if ((File.Exists(armorBackup) || File.Exists(startupLink)) && !list.Contains(50100)) {
                list.Insert(0, 50100);
            }
        }
        return list.ToArray();
    }

    static int? MissingPort(int[] ports) {
        if (ports == null || ports.Length == 0) return null;
        var active = new HashSet<int>();
        foreach (var ep in IPGlobalProperties.GetIPGlobalProperties().GetActiveTcpListeners()) {
            if (!IPAddress.IsLoopback(ep.Address) && !ep.Address.Equals(IPAddress.Any) && !ep.Address.Equals(IPAddress.IPv6Any)) continue;
            active.Add(ep.Port);
        }
        foreach (int p in ports) {
            if (!active.Contains(p)) return p;
        }
        return null;
    }

    static bool WaitForPorts(string appExe, int[] ports) {
        if (MissingPort(ports) == null) return true;
        using (var f = new Form()) using (var timer = new System.Windows.Forms.Timer()) {
            f.Text = "Antigravity · 等待本地代理";
            f.StartPosition = FormStartPosition.CenterScreen;
            f.FormBorderStyle = FormBorderStyle.FixedDialog;
            f.MinimizeBox = f.MaximizeBox = false;
            f.ClientSize = new Size(395, 120);
            f.AutoScaleMode = AutoScaleMode.Dpi;
            try { f.Icon = Icon.ExtractAssociatedIcon(appExe); } catch {}
            var info = new Label { Left = 16, Top = 14, Width = 365, Height = 52 };
            var open = new Button { Left = 159, Top = 76, Width = 120, Height = 30, Text = "直接打开", DialogResult = DialogResult.OK };
            var cancel = new Button { Left = 288, Top = 76, Width = 90, Height = 30, Text = "取消", DialogResult = DialogResult.Cancel };
            f.Controls.AddRange(new Control[] { info, open, cancel });
            f.CancelButton = cancel;
            var clock = Stopwatch.StartNew();
            timer.Interval = 300;
            Action refresh = delegate {
                int? port = MissingPort(ports);
                if (port == null) {
                    timer.Stop();
                    f.DialogResult = DialogResult.OK;
                    return;
                }
                int left = 60 - (int)clock.Elapsed.TotalSeconds;
                if (left > 0) {
                    info.Text = "正在等待本地端口 127.0.0.1:" + port.Value + "，就绪后自动打开。\r\n剩余等待时间：" + left + " 秒。";
                } else {
                    timer.Stop();
                    info.Text = "端口 " + port.Value + " 仍未就绪，请检查本地代理。\r\n直接打开可能会遇到模型加载错误。";
                }
            };
            timer.Tick += delegate { refresh(); };
            refresh();
            if (f.DialogResult == DialogResult.OK) return true;
            timer.Start();
            return f.ShowDialog() == DialogResult.OK;
        }
    }

    static bool AppRunning(string appExe) {
        foreach (var p in Process.GetProcessesByName("Antigravity")) using (p) {
            try {
                if (p.MainWindowHandle != IntPtr.Zero && string.Equals(p.MainModule.FileName, appExe, StringComparison.OrdinalIgnoreCase)) return true;
            } catch {}
        }
        return false;
    }

    static string QuoteArg(string arg) {
        if (string.IsNullOrEmpty(arg)) return "\"\"";
        if (arg.IndexOfAny(new[] { ' ', '\t', '"', '\n', '\r' }) < 0) return arg;
        var sb = new StringBuilder();
        sb.Append('"');
        int bs = 0;
        foreach (char c in arg) {
            if (c == '\\') { bs++; }
            else if (c == '"') { sb.Append('\\', bs * 2 + 1).Append('"'); bs = 0; }
            else { sb.Append('\\', bs).Append(c); bs = 0; }
        }
        sb.Append('\\', bs * 2).Append('"');
        return sb.ToString();
    }

    static int LaunchAndMount(LauncherConfig cfg, List<string> passArgs, bool quiet) {
        bool hasAsm = !string.IsNullOrWhiteSpace(cfg.AsmDir) && File.Exists(cfg.NodeExe) && File.Exists(Path.Combine(cfg.AsmDir, @"scripts\desktop.mjs"));
        bool existing = AppRunning(cfg.AppExe);
        if (!existing) {
            var argList = new List<string>();
            if (hasAsm) {
                var listener = new TcpListener(IPAddress.Loopback, 0);
                listener.Start();
                int port = ((IPEndPoint)listener.LocalEndpoint).Port;
                listener.Stop();
                argList.Add("--remote-debugging-address=127.0.0.1");
                argList.Add("--remote-debugging-port=" + port);
                foreach (string a in passArgs) argList.Add(QuoteArg(a));
                var start = new ProcessStartInfo(cfg.AppExe) {
                    WorkingDirectory = Path.GetDirectoryName(cfg.AppExe),
                    UseShellExecute = false,
                    Arguments = string.Join(" ", argList)
                };
                using (var app = Process.Start(start)) {
                    Note("Started Antigravity PID " + app.Id + " on 127.0.0.1:" + port);
                    bool ready = false;
                    for (int i = 0; i < 80 && !ready && !app.HasExited; i++) {
                        Thread.Sleep(250);
                        foreach (var ep in IPGlobalProperties.GetIPGlobalProperties().GetActiveTcpListeners()) {
                            if (ep.Port != port) continue;
                            if (!IPAddress.IsLoopback(ep.Address)) throw new Exception("侧栏调试端口不是本机地址，已停止自动挂载。");
                            ready = true;
                        }
                    }
                    if (!ready) {
                        Note("Debug port did not become ready in time");
                        return 0;
                    }
                }
                Thread.Sleep(2000);
            } else {
                foreach (string a in passArgs) argList.Add(QuoteArg(a));
                Process.Start(new ProcessStartInfo(cfg.AppExe) {
                    WorkingDirectory = Path.GetDirectoryName(cfg.AppExe),
                    UseShellExecute = false,
                    Arguments = string.Join(" ", argList)
                });
                return 0;
            }
        } else {
            var argList = new List<string>();
            foreach (string a in passArgs) argList.Add(QuoteArg(a));
            Process.Start(new ProcessStartInfo(cfg.AppExe) {
                WorkingDirectory = Path.GetDirectoryName(cfg.AppExe),
                UseShellExecute = false,
                Arguments = string.Join(" ", argList)
            });
            if (!hasAsm) return 0;
            Thread.Sleep(400);
        }

        int maxAttempts = existing ? 2 : 10;
        for (int i = 0; i < maxAttempts; i++) {
            var psi = new ProcessStartInfo(cfg.NodeExe, @"scripts\desktop.mjs mount") {
                WorkingDirectory = cfg.AsmDir,
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                StandardOutputEncoding = Encoding.UTF8,
                StandardErrorEncoding = Encoding.UTF8
            };
            using (var p = Process.Start(psi)) {
                var stdout = p.StandardOutput.ReadToEndAsync();
                var stderr = p.StandardError.ReadToEndAsync();
                if (!p.WaitForExit(30000)) {
                    try { p.Kill(); } catch {}
                    Note("ASM mount timeout");
                    break;
                }
                string err = stderr.Result.Trim();
                Note("ASM exit " + p.ExitCode + " " + stdout.Result.Trim() + (err.Length > 0 ? " | " + err : ""));
                if (p.ExitCode == 0) return 0;
                if (err.Contains("构建有变化") || (existing && err.Contains("调试端口"))) break;
            }
            Thread.Sleep(1500);
        }
        if (!quiet && !existing) {
            MessageBox.Show("ASM 侧栏未能自动挂载，已保留原生界面。\r\n如刚更新过反重力，请运行「更新后适配.vbs」。\r\n日志：" + LogPath, "Antigravity · ASM");
        }
        return existing ? 0 : 4;
    }

    [STAThread]
    static int Main(string[] args) {
        bool check = false;
        bool quiet = false;
        var passArgs = new List<string>();
        foreach (string a in args) {
            if (a == "--check") check = true;
            else if (a == "--quiet") quiet = true;
            else passArgs.Add(a);
        }
        try {
            var cfg = LoadConfig();
            if (!File.Exists(cfg.AppExe)) throw new FileNotFoundException("未找到 Antigravity：" + cfg.AppExe);
            int[] waitPorts = EffectiveWaitPorts(cfg);
            if (check) {
                bool ok = !string.IsNullOrWhiteSpace(cfg.AsmDir)
                    && File.Exists(cfg.NodeExe)
                    && File.Exists(Path.Combine(cfg.AsmDir, @"scripts\desktop.mjs"))
                    && MissingPort(waitPorts) == null;
                return ok ? 0 : 2;
            }
            Application.EnableVisualStyles();
            bool owner;
            using (var gate = new Mutex(true, @"Local\AntigravitySessionManagerLauncher", out owner)) {
                if (!owner) return 0;
                if (!WaitForPorts(cfg.AppExe, waitPorts)) return 1;
                return LaunchAndMount(cfg, passArgs, quiet);
            }
        } catch (Exception e) {
            Note("ERROR " + e);
            if (!check && !quiet) MessageBox.Show(e.Message, "Antigravity · ASM");
            return 3;
        }
    }
}

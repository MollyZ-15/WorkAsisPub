using System.Diagnostics;
using System.Net;
using System.Net.Http.Json;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text.Json;
using System.Windows.Forms;

namespace WorkAsisLauncher;

static class Program
{
    [STAThread]
    static int Main(string[] args)
    {
        if (args.SequenceEqual(new[] { "--self-test" }))
            return SelfTest.RunAsync().GetAwaiter().GetResult();
        if (args.Length != 0) return 2;
        ApplicationConfiguration.Initialize();
        try
        {
            using var session = new LocalServer(Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "WorkAsisPub"));
            Application.Run(new LauncherWindow(session));
            return 0;
        }
        catch (Exception e)
        {
            MessageBox.Show(e.Message, "WorkAsis 无法启动", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }
}

sealed class LauncherWindow : Form
{
    readonly LocalServer server;
    readonly Label status = new() { AutoSize = true, Text = "正在启动 WorkAsis…", Margin = new Padding(10) };
    readonly Button open = new() { Text = "打开 WorkAsis", Enabled = false, AutoSize = true, Margin = new Padding(10) };
    readonly Button folder = new() { Text = "打开数据目录", AutoSize = true, Margin = new Padding(10) };
    readonly Button exit = new() { Text = "退出 WorkAsis", AutoSize = true, Margin = new Padding(10) };
    readonly CancellationTokenSource cancel = new();
    bool closing;
    public LauncherWindow(LocalServer server)
    {
        this.server = server;
        Text = "WorkAsis 本地版";
        StartPosition = FormStartPosition.CenterScreen;
        ClientSize = new System.Drawing.Size(470, 180);
        FormBorderStyle = FormBorderStyle.FixedDialog;
        MaximizeBox = false;
        var layout = new FlowLayoutPanel { Dock = DockStyle.Fill, FlowDirection = FlowDirection.TopDown, WrapContents = false, Padding = new Padding(8) };
        var buttons = new FlowLayoutPanel { AutoSize = true };
        buttons.Controls.AddRange(new Control[] { open, folder, exit });
        layout.Controls.Add(status);
        layout.Controls.Add(new Label { Text = "数据仅保存在本机，关闭本窗口将停止服务。", AutoSize = true, Margin = new Padding(10) });
        layout.Controls.Add(buttons);
        Controls.Add(layout);
        open.Click += (_, _) => OpenBrowser();
        folder.Click += (_, _) => ShellOpen(server.DataRoot);
        exit.Click += (_, _) => Close();
        FormClosing += (_, _) => { closing = true; cancel.Cancel(); server.Stop(); };
        Shown += async (_, _) =>
        {
            try
            {
                await server.StartAsync(cancel.Token);
                if (closing) return;
                status.Text = "已就绪：" + server.Url;
                open.Enabled = true;
                OpenBrowser();
            }
            catch (OperationCanceledException) when (closing) { }
            catch (Exception e)
            {
                if (!closing) { status.Text = "启动失败，请查看数据目录中的 launcher.log"; MessageBox.Show(e.Message, "WorkAsis", MessageBoxButtons.OK, MessageBoxIcon.Error); }
            }
        };
    }
    void OpenBrowser() { if (server.IsRunning) ShellOpen(server.Url + "/work"); else MessageBox.Show("本地服务已停止，请重新启动 WorkAsis。"); }
    static void ShellOpen(string path)
    {
        try { Process.Start(new ProcessStartInfo(path) { UseShellExecute = true }); }
        catch (Exception e) { MessageBox.Show(e.Message, "WorkAsis"); }
    }
}

sealed class LocalServer : IDisposable
{
    readonly FileStream dataLock;
    readonly object gate = new();
    readonly HttpClient http = new(new HttpClientHandler { UseProxy = false }) { Timeout = TimeSpan.FromSeconds(3) };
    Process? child;
    Job? job;
    string instance = "";
    public string DataRoot { get; }
    public int Port { get; private set; }
    public string Url => "http://127.0.0.1:" + Port;
    public bool IsRunning { get { lock (gate) return child is { HasExited: false }; } }

    public LocalServer(string dataRoot)
    {
        DataRoot = Path.GetFullPath(dataRoot);
        Directory.CreateDirectory(DataRoot);
        try { dataLock = new FileStream(Path.Combine(DataRoot, "launcher.lock"), FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None); }
        catch (IOException) { throw new InvalidOperationException("WorkAsis 已在使用此数据目录，请关闭已有窗口后重试。"); }
    }
    public async Task StartAsync(CancellationToken cancel = default)
    {
        var baseDir = AppContext.BaseDirectory;
        var node = Path.Combine(baseDir, "runtime", "node.exe");
        var app = Path.Combine(baseDir, "app");
        if (!File.Exists(node) || !File.Exists(Path.Combine(app, "node_modules", "next", "dist", "bin", "next")))
            throw new InvalidOperationException("安装包不完整。请先解压全部文件，不要只复制 WorkAsis.exe。");
        Directory.CreateDirectory(Path.Combine(DataRoot, "vault"));
        Directory.CreateDirectory(Path.Combine(DataRoot, "data"));
        var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        Port = ((IPEndPoint)listener.LocalEndpoint).Port;
        listener.Stop();
        instance = Convert.ToHexString(RandomNumberGenerator.GetBytes(32));
        var info = new ProcessStartInfo(node) { WorkingDirectory = app, UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true };
        info.ArgumentList.Add(Path.Combine(app, "node_modules", "next", "dist", "bin", "next"));
        info.ArgumentList.Add("start");
        info.ArgumentList.Add("--hostname");
        info.ArgumentList.Add("127.0.0.1");
        info.ArgumentList.Add("--port");
        info.ArgumentList.Add(Port.ToString());
        // Explicit allowlist: never inherit developer toolchain or integration credentials.
        info.Environment.Clear();
        foreach (var key in new[] { "SystemRoot", "WINDIR", "ComSpec", "TEMP", "TMP", "USERPROFILE", "HOME", "LOCALAPPDATA", "APPDATA", "ProgramData", "USERNAME", "USERDOMAIN", "OS", "SystemDrive" })
        {
            var value = Environment.GetEnvironmentVariable(key);
            if (!string.IsNullOrEmpty(value)) info.Environment[key] = value;
        }
        info.Environment["Path"] = Path.GetDirectoryName(node)! + ";" + Environment.SystemDirectory;
        info.Environment["HOSTNAME"] = "127.0.0.1";
        info.Environment["PORT"] = Port.ToString();
        info.Environment["NODE_ENV"] = "production";
        info.Environment["NEXT_TELEMETRY_DISABLED"] = "1";
        info.Environment["WORKASIS_PORTABLE"] = "1";
        info.Environment["WORKASIS_PORTABLE_INSTANCE"] = instance;
        info.Environment["VAULT_PATH"] = Path.Combine(DataRoot, "vault");
        info.Environment["DATABASE_PATH"] = Path.Combine(DataRoot, "data", "index.db");
        info.Environment["APP_DB_PATH"] = Path.Combine(DataRoot, "data", "app.db");
        info.Environment["AGENT_BACKEND"] = "mock";
        // Native Obsidian and a local vault do not require sync or an external account.
        foreach (var scheduler in new[] { "WEREAD", "BBDC", "CALDAV", "XUNJI", "LIBRARY_PROGRESS", "QUANTITY_SYNC" })
            info.Environment[scheduler + "_SCHEDULER_DISABLED"] = "1";
        info.Environment["DSH_HOME"] = Path.Combine(DataRoot, "data", "dsh");
        var logPath = Path.Combine(DataRoot, "launcher.log");
        File.WriteAllText(logPath, "WorkAsis local startup " + DateTimeOffset.Now + Environment.NewLine);
        lock (gate)
        {
            if (child is not null) throw new InvalidOperationException("服务已启动。");
            job = new Job();
            try
            {
                child = Process.Start(info) ?? throw new InvalidOperationException("无法启动内置 Node.js");
                try { job.Attach(child); }
                catch { child.Kill(true); throw; }
                child.OutputDataReceived += (_, e) => Append(logPath, e.Data);
                child.ErrorDataReceived += (_, e) => Append(logPath, e.Data);
                child.BeginOutputReadLine();
                child.BeginErrorReadLine();
            }
            catch { Stop(); throw; }
        }
        try
        {
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancel);
            timeout.CancelAfter(TimeSpan.FromSeconds(90));
            while (true)
            {
                timeout.Token.ThrowIfCancellationRequested();
                if (!IsRunning) throw new InvalidOperationException("本地服务已退出。请查看 launcher.log。");
                try
                {
                    using var receipt = await http.GetAsync(Url + "/api/portable/health", timeout.Token);
                    if (receipt.IsSuccessStatusCode)
                    {
                        using var json = JsonDocument.Parse(await receipt.Content.ReadAsStringAsync(timeout.Token));
                        if (json.RootElement.TryGetProperty("instance", out var value) && value.GetString() == instance)
                            return;
                    }
                }
                catch (Exception e) when (e is HttpRequestException or TaskCanceledException or JsonException) { }
                await Task.Delay(250, timeout.Token);
            }
        }
        catch (OperationCanceledException) when (!cancel.IsCancellationRequested) { Stop(); throw new TimeoutException("本地服务启动超时。请查看 launcher.log。"); }
        catch { Stop(); throw; }
    }
    static void Append(string path, string? line)
    {
        if (line is null) return;
        lock (typeof(LocalServer)) { try { File.AppendAllText(path, line + Environment.NewLine); } catch (IOException) { } }
    }
    public void Stop()
    {
        lock (gate)
        {
            // Closing the Job Object terminates only the owned server and descendants even on launcher crash.
            job?.Dispose();
            job = null;
            if (child is not null)
            {
                try { if (!child.WaitForExit(5000)) { child.Kill(true); child.WaitForExit(5000); } } catch (InvalidOperationException) { }
                child.Dispose();
                child = null;
            }
        }
    }
    public void Dispose() { Stop(); http.Dispose(); dataLock.Dispose(); }
}

sealed class Job : IDisposable
{
    IntPtr handle;
    public Job()
    {
        handle = CreateJobObject(IntPtr.Zero, null);
        if (handle == IntPtr.Zero) throw new System.ComponentModel.Win32Exception();
        var info = new ExtendedLimitInfo { Basic = new BasicLimitInfo { LimitFlags = 0x00002000 } };
        if (!SetInformationJobObject(handle, 9, ref info, (uint)Marshal.SizeOf<ExtendedLimitInfo>()))
        {
            var error = Marshal.GetLastWin32Error(); Dispose(); throw new System.ComponentModel.Win32Exception(error);
        }
    }
    public void Attach(Process p) { if (!AssignProcessToJobObject(handle, p.Handle)) throw new System.ComponentModel.Win32Exception(); }
    public void Dispose() { if (handle != IntPtr.Zero) { CloseHandle(handle); handle = IntPtr.Zero; } }
    [StructLayout(LayoutKind.Sequential)]
    struct BasicLimitInfo { public long PerProcessUserTimeLimit, PerJobUserTimeLimit; public uint LimitFlags; public UIntPtr MinimumWorkingSetSize, MaximumWorkingSetSize; public uint ActiveProcessLimit; public UIntPtr Affinity; public uint PriorityClass, SchedulingClass; }
    [StructLayout(LayoutKind.Sequential)]
    struct IoCounters { public ulong ReadOperationCount, WriteOperationCount, OtherOperationCount, ReadTransferCount, WriteTransferCount, OtherTransferCount; }
    [StructLayout(LayoutKind.Sequential)]
    struct ExtendedLimitInfo { public BasicLimitInfo Basic; public IoCounters Io; public UIntPtr ProcessMemoryLimit, JobMemoryLimit, PeakProcessMemoryUsed, PeakJobMemoryUsed; }
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr CreateJobObject(IntPtr attrs, string? name);
    [DllImport("kernel32.dll", SetLastError = true)] [return: MarshalAs(UnmanagedType.Bool)] static extern bool SetInformationJobObject(IntPtr job, int infoClass, ref ExtendedLimitInfo info, uint len);
    [DllImport("kernel32.dll", SetLastError = true)] [return: MarshalAs(UnmanagedType.Bool)] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
    [DllImport("kernel32.dll")] [return: MarshalAs(UnmanagedType.Bool)] static extern bool CloseHandle(IntPtr handle);
}

static class SelfTest
{
    // Public HTTP behavior in a brand-new isolated data root; the normal profile is never touched.
    public static async Task<int> RunAsync()
    {
        string root = Path.Combine(Path.GetTempPath(), "WorkAsis smoke 中文 " + Guid.NewGuid().ToString("N"));
        try
        {
            string testName = "Portable Windows";
            int previousPort;
            using (var app = new LocalServer(root))
            {
                await app.StartAsync();
                previousPort = app.Port;
                using var client = new HttpClient(new HttpClientHandler { UseProxy = false });
                foreach (string page in new[] { "/", "/work", "/work/taskbook", "/api/settings/vault", "/api/settings/ai" })
                {
                    using var res = await client.GetAsync(app.Url + page);
                    res.EnsureSuccessStatusCode();
                }
                using var ai = JsonDocument.Parse(await client.GetStringAsync(app.Url + "/api/settings/ai"));
                Require(!ai.RootElement.GetProperty("enabled").GetBoolean(), "AI must start disabled");
                using var vault = JsonDocument.Parse(await client.GetStringAsync(app.Url + "/api/settings/vault"));
                Require(string.Equals(vault.RootElement.GetProperty("absolutePath").GetString(), Path.Combine(root, "vault"), StringComparison.OrdinalIgnoreCase), "wrong data directory");
                using var vaultName = JsonDocument.Parse(await client.GetStringAsync(app.Url + "/api/vault-name"));
                Require(vaultName.RootElement.GetProperty("name").GetString() == "vault", "Windows Obsidian vault name incorrect");
                var separate = Path.Combine(root, "工作 笔记");
                Directory.CreateDirectory(separate);
                using var changedVault = await client.PutAsJsonAsync(app.Url + "/api/settings/vault", new { path = separate, obsidianLocalPath = separate });
                changedVault.EnsureSuccessStatusCode();
                using var switched = JsonDocument.Parse(await client.GetStringAsync(app.Url + "/api/vault-name"));
                Require(switched.RootElement.GetProperty("name").GetString() == "工作 笔记", "custom Obsidian vault name incorrect");
                using var saved = await client.PutAsJsonAsync(app.Url + "/api/settings/profile", new { name = testName });
                saved.EnsureSuccessStatusCode();
                using var rejected = new HttpRequestMessage(HttpMethod.Put, app.Url + "/api/settings/profile") { Content = JsonContent.Create(new { name = "BAD" }) };
                rejected.Headers.Add("Origin", "https://untrusted.invalid");
                using var blocked = await client.SendAsync(rejected);
                Require(blocked.StatusCode == HttpStatusCode.Forbidden, "cross-origin write not blocked");
                using var rebinding = new HttpRequestMessage(HttpMethod.Get, app.Url + "/api/settings/profile");
                rebinding.Headers.Host = "untrusted.invalid";
                using var blockedHost = await client.SendAsync(rebinding);
                Require(blockedHost.StatusCode == HttpStatusCode.Forbidden, "non-loopback Host not blocked");
                try { using var second = new LocalServer(root); throw new Exception("second instance accepted"); }
                catch (InvalidOperationException) { }
            }
            Require(!await PortIsOpen(previousPort), "server remained alive after close");
            using (var app = new LocalServer(root))
            {
                await app.StartAsync();
                using var client = new HttpClient(new HttpClientHandler { UseProxy = false });
                using var profile = JsonDocument.Parse(await client.GetStringAsync(app.Url + "/api/settings/profile"));
                Require(profile.RootElement.GetProperty("name").GetString() == testName, "settings not persisted");
                using var persistedVault = JsonDocument.Parse(await client.GetStringAsync(app.Url + "/api/settings/vault"));
                Require(string.Equals(persistedVault.RootElement.GetProperty("absolutePath").GetString(), Path.Combine(root, "工作 笔记"), StringComparison.OrdinalIgnoreCase), "custom vault not persisted");
                Require(File.Exists(Path.Combine(root, "data", "app.db")), "missing app.db");
                Require(Directory.Exists(Path.Combine(root, "vault")), "missing vault");
            }
            Console.WriteLine("PASS: Windows executable, local routes, isolated data, deny cross-origin, restart persistence, shutdown");
            return 0;
        }
        catch (Exception e)
        {
            Console.Error.WriteLine(e);
            try { Console.Error.WriteLine(File.ReadAllText(Path.Combine(root, "launcher.log"))); } catch { }
            return 1;
        }
        finally { try { Directory.Delete(root, true); } catch { } }
    }
    static void Require(bool has, string message) { if (!has) throw new Exception(message); }
    static async Task<bool> PortIsOpen(int port)
    {
        using var c = new TcpClient();
        try { await c.ConnectAsync(IPAddress.Loopback, port).WaitAsync(TimeSpan.FromSeconds(2)); return c.Connected; }
        catch { return false; }
    }
}

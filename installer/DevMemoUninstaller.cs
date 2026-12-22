using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("DevMemo · 开发备忘录 卸载向导")]
[assembly: AssemblyDescription("DevMemo · 开发备忘录 version_1.0.0-a Windows 卸载程序")]
[assembly: AssemblyProduct("DevMemo · 开发备忘录")]
[assembly: AssemblyVersion("1.0.0.0")]
[assembly: AssemblyFileVersion("1.0.0.0")]

namespace DevMemoUninstaller
{
    internal static class Constants
    {
        public const string AppDisplayName = "DevMemo · 开发备忘录";
        public const string AppVersion = "version_1.0.0-a";
        public const string WindowTitle = "DevMemo · 开发备忘录 version_1.0.0-a 卸载向导";
        public const string AppExeName = "DevMemo.exe";
        public const string VersionFileName = "devmemo-version.json";
        public const string UninstallerExeName = "Uninstall.exe";
        public const string ShortcutFileName = "DevMemo · 开发备忘录.lnk";
        public const string UninstallShortcutFileName = "卸载 DevMemo.lnk";
        public const string StartMenuFolderName = "DevMemo";
        public const string RegistrySubKey = @"Software\DevMemo";
        public const string UninstallRegistrySubKey = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\DevMemo";
        public const string RegistryValueInstallDir = "InstallDir";
        public const string RegistryValueInstallLocation = "InstallLocation";
        public const string DataFolderName = "data";
        public const string IconResourceName = "DevMemoIcon.png";
    }

    internal sealed class UninstallerOptions
    {
        public bool Silent;
        public string TargetDir;
        public bool PurgeData;
        public string ShortcutDirOverride;
        public bool NoSelfDelete;
        public bool NoRegistry;
        public bool AutoStart;
        public bool InvalidArgument;
        public string ErrorMessage;
    }

    internal sealed class UninstallResult
    {
        public int DeletedFiles;
        public int DeletedDirs;
        public bool DataPreserved;
        public bool PurgedLocalData;
        public bool PurgedAppData;
        public int RemovedShortcuts;
        public bool RegistryCleaned;
        public bool SelfDeleteScheduled;
        public List<string> Warnings = new List<string>();
    }

    internal static class NativeMethods
    {
        [DllImport("user32.dll")]
        public static extern bool SetProcessDPIAware();
    }

    internal static class Program
    {
        [STAThread]
        private static int Main(string[] args)
        {
            try
            {
                NativeMethods.SetProcessDPIAware();
            }
            catch
            {
                // Ignore if DPI awareness API is unavailable.
            }

            UninstallerOptions options = ParseArguments(args);
            if (options.InvalidArgument)
            {
                if (options.Silent)
                {
                    WriteStderr("[DevMemoUninstaller] 参数错误: " + options.ErrorMessage);
                    return 2;
                }
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                MessageBox.Show(options.ErrorMessage, Constants.WindowTitle, MessageBoxButtons.OK, MessageBoxIcon.Error);
                return 2;
            }

            if (options.Silent)
            {
                return RunSilent(options);
            }

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            using (UninstallerForm form = new UninstallerForm(options))
            {
                Application.Run(form);
            }
            return 0;
        }

        private static UninstallerOptions ParseArguments(string[] args)
        {
            UninstallerOptions opts = new UninstallerOptions();
            if (args == null) return opts;

            for (int i = 0; i < args.Length; i++)
            {
                string arg = args[i];
                if (string.IsNullOrEmpty(arg)) continue;

                if (arg.Equals("/S", StringComparison.OrdinalIgnoreCase) ||
                    arg.Equals("--silent", StringComparison.OrdinalIgnoreCase))
                {
                    opts.Silent = true;
                }
                else if (arg.Equals("/PURGE_DATA", StringComparison.OrdinalIgnoreCase))
                {
                    opts.PurgeData = true;
                }
                else if (arg.Equals("/NO_SELF_DELETE", StringComparison.OrdinalIgnoreCase))
                {
                    opts.NoSelfDelete = true;
                }
                else if (arg.Equals("/NOREGISTRY", StringComparison.OrdinalIgnoreCase))
                {
                    opts.NoRegistry = true;
                }
                else if (arg.Equals("/AUTOSTART", StringComparison.OrdinalIgnoreCase))
                {
                    opts.AutoStart = true;
                }
                else if (arg.StartsWith("/D=", StringComparison.OrdinalIgnoreCase))
                {
                    string val = Unquote(arg.Substring(3));
                    if (val.Length == 0)
                    {
                        opts.InvalidArgument = true;
                        opts.ErrorMessage = "/D= 参数不能为空。";
                        return opts;
                    }
                    opts.TargetDir = val;
                }
                else if (arg.StartsWith("/SHORTCUT_DIR=", StringComparison.OrdinalIgnoreCase))
                {
                    string val = Unquote(arg.Substring(14));
                    if (val.Length == 0)
                    {
                        opts.InvalidArgument = true;
                        opts.ErrorMessage = "/SHORTCUT_DIR= 参数不能为空。";
                        return opts;
                    }
                    opts.ShortcutDirOverride = val;
                }
                else
                {
                    opts.InvalidArgument = true;
                    opts.ErrorMessage = "无法识别的命令行参数：" + arg;
                    return opts;
                }
            }

            return opts;
        }

        private static string Unquote(string raw)
        {
            string trimmed = raw != null ? raw.Trim() : string.Empty;
            if (trimmed.Length >= 2 && trimmed[0] == '"' && trimmed[trimmed.Length - 1] == '"')
            {
                return trimmed.Substring(1, trimmed.Length - 2).Trim();
            }
            return trimmed;
        }

        private static int RunSilent(UninstallerOptions options)
        {
            try
            {
                string rawDir = !string.IsNullOrEmpty(options.TargetDir)
                    ? options.TargetDir
                    : UninstallerCore.GetDefaultTargetDir();

                string err;
                string targetDir = UninstallerCore.ValidateAndNormalizeTargetDir(rawDir, out err);
                if (targetDir == null)
                {
                    WriteStderr("[DevMemoUninstaller] 目录无效: " + err);
                    return 2;
                }

                string currentExePath = Path.GetFullPath(Application.ExecutablePath);
                UninstallResult result = UninstallerCore.ExecuteUninstall(
                    targetDir,
                    options.PurgeData,
                    options.ShortcutDirOverride,
                    options.NoRegistry,
                    options.NoSelfDelete,
                    currentExePath,
                    null,
                    null);

                foreach (string warning in result.Warnings)
                {
                    WriteStderr("[DevMemoUninstaller] 警告: " + warning);
                }
                return 0;
            }
            catch (Exception ex)
            {
                WriteStderr("[DevMemoUninstaller] 静默卸载失败: " + ex.Message);
                return 1;
            }
        }

        public static void WriteStderr(string message)
        {
            try
            {
                Console.Error.WriteLine(message);
            }
            catch
            {
                // Ignore if no stderr handle is attached.
            }
        }
    }

    internal static class UninstallerCore
    {
        public static string GetDefaultTargetDir()
        {
            string exeDir = Path.GetDirectoryName(Path.GetFullPath(Application.ExecutablePath));
            if (string.IsNullOrEmpty(exeDir))
            {
                return Directory.GetCurrentDirectory();
            }
            return exeDir;
        }

        public static string ValidateAndNormalizeTargetDir(string rawDir, out string errorMessage)
        {
            errorMessage = null;
            if (string.IsNullOrEmpty(rawDir) || rawDir.Trim().Length == 0)
            {
                errorMessage = "未指定有效的卸载目录。";
                return null;
            }

            string normalized;
            try
            {
                normalized = Path.GetFullPath(rawDir.Trim());
            }
            catch (Exception ex)
            {
                errorMessage = "卸载目录路径无效：" + ex.Message;
                return null;
            }

            string root = Path.GetPathRoot(normalized);
            if (!string.IsNullOrEmpty(root) &&
                string.Equals(
                    normalized.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar),
                    root.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar),
                    StringComparison.OrdinalIgnoreCase))
            {
                errorMessage = "安全限制：拒绝卸载磁盘根目录。";
                return null;
            }

            normalized = normalized.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
            if (!Directory.Exists(normalized))
            {
                errorMessage = "目标目录不存在：" + normalized;
                return null;
            }

            bool looksLikeDevMemo =
                File.Exists(Path.Combine(normalized, Constants.AppExeName)) ||
                File.Exists(Path.Combine(normalized, Constants.VersionFileName)) ||
                File.Exists(Path.Combine(normalized, Constants.UninstallerExeName));

            if (!looksLikeDevMemo)
            {
                errorMessage = "目标目录中未检测到 DevMemo 程序文件，已取消卸载以保护其他文件。";
                return null;
            }

            return normalized;
        }

        public static string GetAppDataFallbackDataDir()
        {
            string appData = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
            if (string.IsNullOrEmpty(appData)) return null;
            return Path.Combine(Path.Combine(appData, "dev-memo"), Constants.DataFolderName);
        }

        public static bool IsAdministrator()
        {
            try
            {
                using (WindowsIdentity identity = WindowsIdentity.GetCurrent())
                {
                    if (identity == null) return false;
                    WindowsPrincipal principal = new WindowsPrincipal(identity);
                    return principal.IsInRole(WindowsBuiltInRole.Administrator);
                }
            }
            catch
            {
                return false;
            }
        }

        public static bool RequiresElevationForDirectory(string targetDir)
        {
            if (IsAdministrator()) return false;
            try
            {
                string probeDir = targetDir;
                while (!string.IsNullOrEmpty(probeDir) && !Directory.Exists(probeDir))
                {
                    string parent = Path.GetDirectoryName(probeDir);
                    if (string.Equals(parent, probeDir, StringComparison.OrdinalIgnoreCase)) break;
                    probeDir = parent;
                }
                if (string.IsNullOrEmpty(probeDir) || !Directory.Exists(probeDir))
                {
                    return true;
                }

                string probeFile = Path.Combine(probeDir, ".devmemo-uac-" + Guid.NewGuid().ToString("N"));
                using (FileStream fs = new FileStream(probeFile, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                {
                    fs.WriteByte(1);
                }
                File.Delete(probeFile);
                return false;
            }
            catch (UnauthorizedAccessException)
            {
                return true;
            }
            catch
            {
                return true;
            }
        }

        public static string EnsureTrailingSeparator(string dir)
        {
            string full = Path.GetFullPath(dir);
            if (!full.EndsWith(Path.DirectorySeparatorChar.ToString(), StringComparison.Ordinal))
            {
                full += Path.DirectorySeparatorChar;
            }
            return full;
        }

        public static List<Process> FindRunningProcessesInDir(string targetDir)
        {
            List<Process> matched = new List<Process>();
            if (string.IsNullOrEmpty(targetDir)) return matched;

            string prefix = EnsureTrailingSeparator(targetDir);
            int currentPid = Process.GetCurrentProcess().Id;
            string exeProcessName = Path.GetFileNameWithoutExtension(Constants.AppExeName);

            Process[] processes;
            try
            {
                processes = Process.GetProcessesByName(exeProcessName);
            }
            catch
            {
                return matched;
            }

            foreach (Process proc in processes)
            {
                bool keep = false;
                try
                {
                    if (proc.Id != currentPid && !proc.HasExited)
                    {
                        string modulePath = proc.MainModule != null ? proc.MainModule.FileName : null;
                        if (!string.IsNullOrEmpty(modulePath))
                        {
                            string fullModulePath = Path.GetFullPath(modulePath);
                            if (fullModulePath.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
                            {
                                matched.Add(proc);
                                keep = true;
                            }
                        }
                    }
                }
                catch
                {
                    // Skip inaccessible processes.
                }
                finally
                {
                    if (!keep)
                    {
                        proc.Dispose();
                    }
                }
            }

            return matched;
        }

        public static void TerminateProcessesAndWait(List<Process> processes)
        {
            if (processes == null || processes.Count == 0) return;

            try
            {
                foreach (Process proc in processes)
                {
                    try
                    {
                        if (!proc.HasExited && proc.MainWindowHandle != IntPtr.Zero)
                        {
                            proc.CloseMainWindow();
                        }
                    }
                    catch
                    {
                        // Ignore and fallback to Kill.
                    }
                }

                Stopwatch sw = Stopwatch.StartNew();
                while (sw.ElapsedMilliseconds < 2000)
                {
                    bool anyAlive = false;
                    foreach (Process proc in processes)
                    {
                        try
                        {
                            if (!proc.HasExited)
                            {
                                anyAlive = true;
                                break;
                            }
                        }
                        catch
                        {
                            // Ignore exited/inaccessible process.
                        }
                    }
                    if (!anyAlive) break;
                    Thread.Sleep(100);
                }

                foreach (Process proc in processes)
                {
                    try
                    {
                        if (!proc.HasExited)
                        {
                            proc.Kill();
                        }
                    }
                    catch
                    {
                        // Process may have exited concurrently.
                    }
                }

                foreach (Process proc in processes)
                {
                    try
                    {
                        if (!proc.HasExited)
                        {
                            proc.WaitForExit(3000);
                        }
                    }
                    catch
                    {
                        // Ignore wait errors.
                    }
                }
            }
            finally
            {
                foreach (Process proc in processes)
                {
                    proc.Dispose();
                }
            }
        }

        private static bool IsTopLevelDataName(string name)
        {
            return string.Equals(name, Constants.DataFolderName, StringComparison.OrdinalIgnoreCase);
        }

        private static void Report(Action<string> reportStatus, Action<int> reportPercent, string msg, int percent)
        {
            if (reportStatus != null) reportStatus(msg);
            if (reportPercent != null) reportPercent(Math.Max(0, Math.Min(100, percent)));
        }

        public static UninstallResult ExecuteUninstall(
            string targetDir,
            bool purgeData,
            string shortcutDirOverride,
            bool noRegistry,
            bool noSelfDelete,
            string currentExePath,
            Action<string> reportStatus,
            Action<int> reportPercent)
        {
            UninstallResult result = new UninstallResult();
            string normalizedTarget = Path.GetFullPath(targetDir).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
            string normalizedSelf = !string.IsNullOrEmpty(currentExePath)
                ? Path.GetFullPath(currentExePath)
                : string.Empty;

            // 1. Close running DevMemo processes in targetDir
            Report(reportStatus, reportPercent, "正在检查运行中的 DevMemo 进程...", 10);
            List<Process> running = FindRunningProcessesInDir(normalizedTarget);
            if (running.Count > 0)
            {
                Report(reportStatus, reportPercent, "正在关闭运行中的 DevMemo...", 20);
                TerminateProcessesAndWait(running);
                Thread.Sleep(250);
            }

            // 2. Remove shortcuts
            Report(reportStatus, reportPercent, "正在清理快捷方式...", 35);
            result.RemovedShortcuts = RemoveShortcuts(shortcutDirOverride, result.Warnings);

            // 3. Clean registry keys pointing to this targetDir
            if (!noRegistry)
            {
                Report(reportStatus, reportPercent, "正在清理卸载注册表项...", 50);
                result.RegistryCleaned = CleanRegistryForDir(normalizedTarget, result.Warnings);
            }

            // 4. Delete files and subdirectories
            Report(reportStatus, reportPercent, "正在删除程序文件...", 65);
            string localDataDir = Path.Combine(normalizedTarget, Constants.DataFolderName);
            bool hadLocalData = Directory.Exists(localDataDir);

            string[] subDirs = Directory.GetDirectories(normalizedTarget);
            foreach (string dir in subDirs)
            {
                string name = Path.GetFileName(dir);
                if (IsTopLevelDataName(name))
                {
                    if (!purgeData)
                    {
                        result.DataPreserved = true;
                        continue;
                    }
                    DeleteDirectoryWithRetry(dir);
                    result.DeletedDirs++;
                    result.PurgedLocalData = true;
                    continue;
                }

                DeleteDirectoryWithRetry(dir);
                result.DeletedDirs++;
            }

            string[] files = Directory.GetFiles(normalizedTarget);
            foreach (string file in files)
            {
                string fullFile = Path.GetFullPath(file);
                bool isSelfExe = !string.IsNullOrEmpty(normalizedSelf) &&
                    string.Equals(fullFile, normalizedSelf, StringComparison.OrdinalIgnoreCase);

                if (isSelfExe)
                {
                    continue;
                }

                // Also keep Uninstall.exe inside targetDir if running from a different copy? No, if invoked via /D we still leave self only.
                DeleteFileWithRetry(fullFile);
                result.DeletedFiles++;
            }

            // If user opted to purge data and no local data/ existed (e.g. Program Files fallback mode),
            // also remove %APPDATA%\dev-memo\data (skipped when /SHORTCUT_DIR override is active for isolated tests).
            if (purgeData && !hadLocalData && string.IsNullOrEmpty(shortcutDirOverride))
            {
                string fallbackData = GetAppDataFallbackDataDir();
                if (!string.IsNullOrEmpty(fallbackData) && Directory.Exists(fallbackData))
                {
                    try
                    {
                        Report(reportStatus, reportPercent, "正在删除用户数据目录...", 82);
                        DeleteDirectoryWithRetry(fallbackData);
                        result.PurgedAppData = true;
                    }
                    catch (Exception ex)
                    {
                        result.Warnings.Add("无法删除用户数据目录 " + fallbackData + "：" + ex.Message);
                    }
                }
            }

            // 5. Schedule delayed self-deletion of Uninstall.exe (and empty rmdir without /S so preserved data/ is safe)
            if (!noSelfDelete && !string.IsNullOrEmpty(normalizedSelf) && File.Exists(normalizedSelf))
            {
                Report(reportStatus, reportPercent, "正在安排清理卸载程序...", 92);
                try
                {
                    ScheduleSelfDelete(normalizedSelf, normalizedTarget);
                    result.SelfDeleteScheduled = true;
                }
                catch (Exception ex)
                {
                    result.Warnings.Add("无法安排自删除卸载程序：" + ex.Message);
                }
            }

            Report(reportStatus, reportPercent, "卸载已完成。", 100);
            return result;
        }

        private static int RemoveShortcuts(string shortcutDirOverride, List<string> warnings)
        {
            int removed = 0;

            if (!string.IsNullOrEmpty(shortcutDirOverride))
            {
                string overrideDir = Path.GetFullPath(shortcutDirOverride);
                removed += TryDeleteFile(Path.Combine(overrideDir, Constants.ShortcutFileName), warnings);
                removed += TryDeleteFile(Path.Combine(overrideDir, Constants.UninstallShortcutFileName), warnings);

                string overrideSubDir = Path.Combine(overrideDir, Constants.StartMenuFolderName);
                if (Directory.Exists(overrideSubDir))
                {
                    removed += TryDeleteFile(Path.Combine(overrideSubDir, Constants.ShortcutFileName), warnings);
                    removed += TryDeleteFile(Path.Combine(overrideSubDir, Constants.UninstallShortcutFileName), warnings);
                    TryDeleteEmptyDir(overrideSubDir);
                }
                return removed;
            }

            string desktop = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
            if (!string.IsNullOrEmpty(desktop))
            {
                removed += TryDeleteFile(Path.Combine(desktop, Constants.ShortcutFileName), warnings);
            }

            string programs = Environment.GetFolderPath(Environment.SpecialFolder.Programs);
            if (!string.IsNullOrEmpty(programs))
            {
                // Legacy shortcut placed directly under Programs\
                removed += TryDeleteFile(Path.Combine(programs, Constants.ShortcutFileName), warnings);

                string appMenuDir = Path.Combine(programs, Constants.StartMenuFolderName);
                if (Directory.Exists(appMenuDir))
                {
                    removed += TryDeleteFile(Path.Combine(appMenuDir, Constants.ShortcutFileName), warnings);
                    removed += TryDeleteFile(Path.Combine(appMenuDir, Constants.UninstallShortcutFileName), warnings);
                    TryDeleteEmptyDir(appMenuDir);
                }
            }

            return removed;
        }

        private static int TryDeleteFile(string filePath, List<string> warnings)
        {
            try
            {
                if (File.Exists(filePath))
                {
                    File.Delete(filePath);
                    return 1;
                }
            }
            catch (Exception ex)
            {
                warnings.Add("清理快捷方式失败 " + filePath + "：" + ex.Message);
            }
            return 0;
        }

        private static void TryDeleteEmptyDir(string dirPath)
        {
            try
            {
                if (Directory.Exists(dirPath) &&
                    Directory.GetFiles(dirPath).Length == 0 &&
                    Directory.GetDirectories(dirPath).Length == 0)
                {
                    Directory.Delete(dirPath, false);
                }
            }
            catch
            {
                // Ignore if directory is non-empty or locked.
            }
        }

        private static bool CleanRegistryForDir(string targetDir, List<string> warnings)
        {
            bool cleanedAny = false;
            cleanedAny |= TryDeleteKeyIfMatchesDir(Registry.CurrentUser, Constants.UninstallRegistrySubKey, Constants.RegistryValueInstallLocation, targetDir, warnings);
            cleanedAny |= TryDeleteKeyIfMatchesDir(Registry.CurrentUser, Constants.RegistrySubKey, Constants.RegistryValueInstallDir, targetDir, warnings);

            if (IsAdministrator())
            {
                cleanedAny |= TryDeleteKeyIfMatchesDir(Registry.LocalMachine, Constants.UninstallRegistrySubKey, Constants.RegistryValueInstallLocation, targetDir, warnings);
                cleanedAny |= TryDeleteKeyIfMatchesDir(Registry.LocalMachine, Constants.RegistrySubKey, Constants.RegistryValueInstallDir, targetDir, warnings);
            }
            return cleanedAny;
        }

        private static bool TryDeleteKeyIfMatchesDir(
            RegistryKey root,
            string subKeyPath,
            string dirValueName,
            string targetDir,
            List<string> warnings)
        {
            try
            {
                bool shouldDelete = false;
                using (RegistryKey key = root.OpenSubKey(subKeyPath, false))
                {
                    if (key == null) return false;
                    string stored = key.GetValue(dirValueName) as string;
                    if (string.IsNullOrEmpty(stored) || stored.Trim().Length == 0)
                    {
                        shouldDelete = true;
                    }
                    else
                    {
                        string normalizedStored = Path.GetFullPath(stored.Trim())
                            .TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
                        if (string.Equals(normalizedStored, targetDir, StringComparison.OrdinalIgnoreCase))
                        {
                            shouldDelete = true;
                        }
                    }
                }

                if (shouldDelete)
                {
                    root.DeleteSubKeyTree(subKeyPath, false);
                    return true;
                }
            }
            catch (Exception ex)
            {
                warnings.Add("清理注册表项失败 " + subKeyPath + "：" + ex.Message);
            }
            return false;
        }

        private static void DeleteDirectoryWithRetry(string dirPath)
        {
            const int maxAttempts = 5;
            for (int attempt = 1; attempt <= maxAttempts; attempt++)
            {
                try
                {
                    if (!Directory.Exists(dirPath)) return;
                    ClearReadOnlyRecursive(dirPath);
                    Directory.Delete(dirPath, true);
                    return;
                }
                catch (Exception ex)
                {
                    if (attempt == maxAttempts || (!(ex is IOException) && !(ex is UnauthorizedAccessException)))
                    {
                        throw new IOException("无法删除目录：" + dirPath + "（" + ex.Message + "）", ex);
                    }
                    Thread.Sleep(300);
                }
            }
        }

        private static void ClearReadOnlyRecursive(string dirPath)
        {
            foreach (string file in Directory.GetFiles(dirPath))
            {
                try
                {
                    FileAttributes attrs = File.GetAttributes(file);
                    if ((attrs & FileAttributes.ReadOnly) == FileAttributes.ReadOnly)
                    {
                        File.SetAttributes(file, attrs & ~FileAttributes.ReadOnly);
                    }
                }
                catch
                {
                    // Best effort.
                }
            }
            foreach (string subDir in Directory.GetDirectories(dirPath))
            {
                ClearReadOnlyRecursive(subDir);
            }
        }

        private static void DeleteFileWithRetry(string filePath)
        {
            const int maxAttempts = 5;
            for (int attempt = 1; attempt <= maxAttempts; attempt++)
            {
                try
                {
                    if (!File.Exists(filePath)) return;
                    FileAttributes attrs = File.GetAttributes(filePath);
                    if ((attrs & FileAttributes.ReadOnly) == FileAttributes.ReadOnly)
                    {
                        File.SetAttributes(filePath, attrs & ~FileAttributes.ReadOnly);
                    }
                    File.Delete(filePath);
                    return;
                }
                catch (Exception ex)
                {
                    if (attempt == maxAttempts || (!(ex is IOException) && !(ex is UnauthorizedAccessException)))
                    {
                        throw new IOException("无法删除文件：" + filePath + "（" + ex.Message + "）", ex);
                    }
                    Thread.Sleep(300);
                }
            }
        }

        private static void ScheduleSelfDelete(string selfExePath, string targetDir)
        {
            string cmd = string.Format(
                "/C ping 127.0.0.1 -n 2 >nul & del /F /Q \"{0}\" & rmdir \"{1}\"",
                selfExePath,
                targetDir);

            ProcessStartInfo psi = new ProcessStartInfo();
            psi.FileName = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.System), "cmd.exe");
            psi.Arguments = cmd;
            psi.WorkingDirectory = Path.GetTempPath();
            psi.CreateNoWindow = true;
            psi.UseShellExecute = false;
            psi.WindowStyle = ProcessWindowStyle.Hidden;
            Process.Start(psi);
        }

        public static string QuoteArg(string value)
        {
            if (string.IsNullOrEmpty(value)) return "\"\"";
            if (value.IndexOfAny(new char[] { ' ', '\t', '"' }) < 0) return value;
            return "\"" + value.TrimEnd('\\') + "\"";
        }
    }

    internal sealed class UninstallerForm : Form
    {
        private readonly UninstallerOptions _options;
        private readonly string _targetDir;
        private readonly string _localDataDir;
        private readonly bool _hasLocalData;
        private readonly string _fallbackDataDir;

        private readonly Label _lblTargetDir;
        private readonly CheckBox _chkPurgeData;
        private readonly Panel _bannerPanel;
        private readonly Label _lblBanner;
        private readonly Label _lblStatus;
        private readonly ProgressBar _progressBar;
        private readonly Label _lblFooterTip;
        private readonly Button _btnPrimary;
        private readonly Button _btnCancel;

        private Icon _appIcon;
        private Bitmap _headerIconBmp;
        private bool _uninstalling;
        private bool _completed;

        public UninstallerForm(UninstallerOptions options)
        {
            _options = options;
            string rawDir = !string.IsNullOrEmpty(options.TargetDir)
                ? options.TargetDir
                : UninstallerCore.GetDefaultTargetDir();
            string err;
            _targetDir = UninstallerCore.ValidateAndNormalizeTargetDir(rawDir, out err) ?? rawDir;
            _localDataDir = Path.Combine(_targetDir, Constants.DataFolderName);
            _hasLocalData = Directory.Exists(_localDataDir);
            _fallbackDataDir = UninstallerCore.GetAppDataFallbackDataDir();

            Text = Constants.WindowTitle;
            FormBorderStyle = FormBorderStyle.FixedDialog;
            MaximizeBox = false;
            MinimizeBox = true;
            StartPosition = FormStartPosition.CenterScreen;
            AutoScaleDimensions = new SizeF(96F, 96F);
            AutoScaleMode = AutoScaleMode.Dpi;
            BackColor = Color.FromArgb(248, 250, 252);
            Font = new Font("Microsoft YaHei UI", 9F, FontStyle.Regular);
            ClientSize = new Size(560, 392);

            _appIcon = LoadAssociatedIcon();
            if (_appIcon != null)
            {
                Icon = _appIcon;
            }
            _headerIconBmp = LoadHeaderIconBitmap();

            // Header panel
            Panel headerPanel = new Panel();
            headerPanel.Location = new Point(0, 0);
            headerPanel.Size = new Size(560, 84);
            headerPanel.Paint += OnHeaderPaint;

            Label lblHeaderTitle = new Label();
            lblHeaderTitle.Text = Constants.AppDisplayName;
            lblHeaderTitle.Font = new Font("Microsoft YaHei UI", 16F, FontStyle.Bold);
            lblHeaderTitle.ForeColor = Color.White;
            lblHeaderTitle.BackColor = Color.Transparent;
            lblHeaderTitle.AutoSize = true;
            lblHeaderTitle.Location = new Point(80, 17);

            Label lblHeaderSub = new Label();
            lblHeaderSub.Text = "卸载程序  ·  " + Constants.AppVersion + "  ·  默认完整保留本地数据";
            lblHeaderSub.Font = new Font("Microsoft YaHei UI", 9.5F, FontStyle.Regular);
            lblHeaderSub.ForeColor = Color.FromArgb(219, 234, 254);
            lblHeaderSub.BackColor = Color.Transparent;
            lblHeaderSub.AutoSize = true;
            lblHeaderSub.Location = new Point(82, 50);

            headerPanel.Controls.Add(lblHeaderTitle);
            headerPanel.Controls.Add(lblHeaderSub);

            // Body card
            Panel bodyPanel = new Panel();
            bodyPanel.Location = new Point(24, 102);
            bodyPanel.Size = new Size(512, 224);
            bodyPanel.BackColor = Color.White;
            bodyPanel.Paint += OnCardPaint;

            Label lblDirTitle = new Label();
            lblDirTitle.Text = "即将卸载的安装目录";
            lblDirTitle.Font = new Font("Microsoft YaHei UI", 9.5F, FontStyle.Bold);
            lblDirTitle.ForeColor = Color.FromArgb(15, 23, 42);
            lblDirTitle.AutoSize = true;
            lblDirTitle.Location = new Point(18, 16);

            _lblTargetDir = new Label();
            _lblTargetDir.Text = _targetDir;
            _lblTargetDir.Location = new Point(18, 40);
            _lblTargetDir.Size = new Size(476, 26);
            _lblTargetDir.BorderStyle = BorderStyle.FixedSingle;
            _lblTargetDir.BackColor = Color.FromArgb(248, 250, 252);
            _lblTargetDir.ForeColor = Color.FromArgb(51, 65, 85);
            _lblTargetDir.TextAlign = ContentAlignment.MiddleLeft;
            _lblTargetDir.AutoEllipsis = true;
            _lblTargetDir.Padding = new Padding(6, 0, 6, 0);

            _chkPurgeData = new CheckBox();
            _chkPurgeData.Text = "同时删除本地数据（data/ 目录与用户数据目录中的待办、笔记和图片附件）";
            _chkPurgeData.Location = new Point(18, 76);
            _chkPurgeData.Size = new Size(476, 24);
            _chkPurgeData.ForeColor = Color.FromArgb(30, 41, 59);
            _chkPurgeData.Checked = options.PurgeData;
            _chkPurgeData.CheckedChanged += delegate { UpdateBanner(); };

            _bannerPanel = new Panel();
            _bannerPanel.Location = new Point(18, 108);
            _bannerPanel.Size = new Size(476, 52);
            _bannerPanel.Paint += OnBannerPaint;

            _lblBanner = new Label();
            _lblBanner.Location = new Point(12, 5);
            _lblBanner.Size = new Size(452, 42);
            _lblBanner.TextAlign = ContentAlignment.MiddleLeft;
            _lblBanner.Font = new Font("Microsoft YaHei UI", 8.5F, FontStyle.Regular);
            _lblBanner.BackColor = Color.Transparent;
            _bannerPanel.Controls.Add(_lblBanner);

            _lblStatus = new Label();
            _lblStatus.Text = "准备就绪，点击「立即卸载」开始。";
            _lblStatus.Location = new Point(18, 170);
            _lblStatus.Size = new Size(476, 20);
            _lblStatus.AutoEllipsis = true;
            _lblStatus.ForeColor = Color.FromArgb(71, 85, 105);
            _lblStatus.Font = new Font("Microsoft YaHei UI", 8.75F, FontStyle.Regular);

            _progressBar = new ProgressBar();
            _progressBar.Location = new Point(18, 193);
            _progressBar.Size = new Size(476, 18);
            _progressBar.Minimum = 0;
            _progressBar.Maximum = 100;
            _progressBar.Value = 0;
            _progressBar.Style = ProgressBarStyle.Continuous;

            bodyPanel.Controls.Add(lblDirTitle);
            bodyPanel.Controls.Add(_lblTargetDir);
            bodyPanel.Controls.Add(_chkPurgeData);
            bodyPanel.Controls.Add(_bannerPanel);
            bodyPanel.Controls.Add(_lblStatus);
            bodyPanel.Controls.Add(_progressBar);

            Panel footerLine = new Panel();
            footerLine.Location = new Point(0, 340);
            footerLine.Size = new Size(560, 1);
            footerLine.BackColor = Color.FromArgb(226, 232, 240);

            _lblFooterTip = new Label();
            _lblFooterTip.Font = new Font("Microsoft YaHei UI", 8.25F, FontStyle.Regular);
            _lblFooterTip.ForeColor = Color.FromArgb(100, 116, 139);
            _lblFooterTip.AutoSize = true;
            _lblFooterTip.Location = new Point(24, 360);

            _btnPrimary = new Button();
            _btnPrimary.Text = "立即卸载";
            _btnPrimary.Location = new Point(342, 351);
            _btnPrimary.Size = new Size(104, 32);
            _btnPrimary.BackColor = Color.FromArgb(220, 38, 38);
            _btnPrimary.ForeColor = Color.White;
            _btnPrimary.FlatStyle = FlatStyle.Flat;
            _btnPrimary.FlatAppearance.BorderSize = 0;
            _btnPrimary.Font = new Font("Microsoft YaHei UI", 9F, FontStyle.Bold);
            _btnPrimary.Cursor = Cursors.Hand;
            _btnPrimary.Click += OnPrimaryClick;

            _btnCancel = new Button();
            _btnCancel.Text = "取消";
            _btnCancel.Location = new Point(454, 351);
            _btnCancel.Size = new Size(82, 32);
            _btnCancel.FlatStyle = FlatStyle.System;
            _btnCancel.Click += OnCancelClick;

            Controls.Add(headerPanel);
            Controls.Add(bodyPanel);
            Controls.Add(footerLine);
            Controls.Add(_lblFooterTip);
            Controls.Add(_btnPrimary);
            Controls.Add(_btnCancel);

            AcceptButton = _btnPrimary;
            CancelButton = _btnCancel;

            FormClosing += OnFormClosingHandler;
            Shown += OnFormShown;

            UpdateBanner();
        }

        private void OnFormShown(object sender, EventArgs e)
        {
            if (_options.AutoStart && !_uninstalling && !_completed)
            {
                BeginUninstallWorkflow(true);
            }
        }

        private static Icon LoadAssociatedIcon()
        {
            try
            {
                return Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            }
            catch
            {
                return null;
            }
        }

        private Bitmap LoadHeaderIconBitmap()
        {
            try
            {
                Assembly asm = Assembly.GetExecutingAssembly();
                using (Stream s = asm.GetManifestResourceStream(Constants.IconResourceName))
                {
                    if (s != null)
                    {
                        using (Image img = Image.FromStream(s))
                        {
                            return new Bitmap(img);
                        }
                    }
                }
            }
            catch
            {
                // Fallback below.
            }

            try
            {
                if (_appIcon != null)
                {
                    return _appIcon.ToBitmap();
                }
            }
            catch
            {
                // Ignore.
            }
            return null;
        }

        private static GraphicsPath CreateRoundedRect(Rectangle bounds, int radius)
        {
            int d = radius * 2;
            GraphicsPath path = new GraphicsPath();
            path.AddArc(bounds.X, bounds.Y, d, d, 180, 90);
            path.AddArc(bounds.Right - d, bounds.Y, d, d, 270, 90);
            path.AddArc(bounds.Right - d, bounds.Bottom - d, d, d, 0, 90);
            path.AddArc(bounds.X, bounds.Bottom - d, d, d, 90, 90);
            path.CloseFigure();
            return path;
        }

        private void OnHeaderPaint(object sender, PaintEventArgs e)
        {
            Panel p = (Panel)sender;
            using (LinearGradientBrush brush = new LinearGradientBrush(
                p.ClientRectangle,
                Color.FromArgb(30, 58, 138),
                Color.FromArgb(37, 99, 235),
                LinearGradientMode.Horizontal))
            {
                e.Graphics.FillRectangle(brush, p.ClientRectangle);
            }

            if (_headerIconBmp != null)
            {
                Rectangle iconRect = new Rectangle(24, 20, 44, 44);
                e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
                e.Graphics.InterpolationMode = InterpolationMode.HighQualityBicubic;
                using (GraphicsPath clip = CreateRoundedRect(iconRect, 10))
                {
                    e.Graphics.SetClip(clip);
                    e.Graphics.DrawImage(_headerIconBmp, iconRect);
                    e.Graphics.ResetClip();
                }
            }
        }

        private void OnCardPaint(object sender, PaintEventArgs e)
        {
            Panel p = (Panel)sender;
            using (Pen pen = new Pen(Color.FromArgb(226, 232, 240), 1))
            {
                e.Graphics.DrawRectangle(pen, 0, 0, p.Width - 1, p.Height - 1);
            }
        }

        private void OnBannerPaint(object sender, PaintEventArgs e)
        {
            Panel p = (Panel)sender;
            Color borderColor = _chkPurgeData.Checked
                ? Color.FromArgb(248, 113, 113)
                : Color.FromArgb(147, 197, 253);
            using (Pen pen = new Pen(borderColor, 1))
            {
                e.Graphics.DrawRectangle(pen, 0, 0, p.Width - 1, p.Height - 1);
            }
        }

        private string GetTargetDataDescription()
        {
            if (_hasLocalData)
            {
                return _localDataDir;
            }
            if (!string.IsNullOrEmpty(_fallbackDataDir) && Directory.Exists(_fallbackDataDir))
            {
                return _fallbackDataDir;
            }
            return _localDataDir;
        }

        private void UpdateBanner()
        {
            if (_chkPurgeData.Checked)
            {
                _bannerPanel.BackColor = Color.FromArgb(254, 242, 242);
                _lblBanner.ForeColor = Color.FromArgb(153, 27, 27);
                _lblBanner.Text = "警告：勾选后将永久删除以下目录中的全部待办、笔记和图片附件（不可恢复）：\n" + GetTargetDataDescription();
            }
            else
            {
                _bannerPanel.BackColor = Color.FromArgb(239, 246, 255);
                _lblBanner.ForeColor = Color.FromArgb(30, 64, 175);
                _lblBanner.Text = "仅卸载程序与快捷方式，您的本地数据将被完整保留。\n如需重新安装，未来可继续无缝读取原有数据。";
            }
            _bannerPanel.Invalidate();

            bool needElevation = UninstallerCore.RequiresElevationForDirectory(_targetDir);
            if (needElevation)
            {
                _lblFooterTip.Text = "卸载受保护目录需要管理员权限 · 点击卸载时将请求 UAC 授权";
            }
            else
            {
                _lblFooterTip.Text = "当前目录可直接清理 · 卸载完成后将自动移除卸载程序";
            }
        }

        private void OnPrimaryClick(object sender, EventArgs e)
        {
            if (_completed)
            {
                Close();
                return;
            }
            if (_uninstalling) return;

            BeginUninstallWorkflow(false);
        }

        private void BeginUninstallWorkflow(bool skipConfirm)
        {
            string err;
            string validDir = UninstallerCore.ValidateAndNormalizeTargetDir(_targetDir, out err);
            if (validDir == null)
            {
                MessageBox.Show(err, Constants.WindowTitle, MessageBoxButtons.OK, MessageBoxIcon.Error);
                return;
            }

            bool purgeData = _chkPurgeData.Checked;
            if (!skipConfirm && purgeData)
            {
                string confirmMsg =
                    "您已勾选「同时删除本地数据」，这将永久删除以下目录中的全部待办、笔记和图片附件，且无法恢复：\n\n" +
                    GetTargetDataDescription() + "\n\n确定继续卸载并删除本地数据吗？";
                DialogResult dr = MessageBox.Show(
                    confirmMsg,
                    Constants.WindowTitle,
                    MessageBoxButtons.YesNo,
                    MessageBoxIcon.Warning,
                    MessageBoxDefaultButton.Button2);
                if (dr != DialogResult.Yes)
                {
                    return;
                }
            }

            // On-demand UAC elevation when removing from protected directories such as Program Files
            if (UninstallerCore.RequiresElevationForDirectory(validDir))
            {
                try
                {
                    List<string> args = new List<string>();
                    args.Add("/AUTOSTART");
                    args.Add("/D=" + UninstallerCore.QuoteArg(validDir));
                    if (purgeData) args.Add("/PURGE_DATA");
                    if (!string.IsNullOrEmpty(_options.ShortcutDirOverride))
                    {
                        args.Add("/SHORTCUT_DIR=" + UninstallerCore.QuoteArg(_options.ShortcutDirOverride));
                    }
                    if (_options.NoRegistry) args.Add("/NOREGISTRY");
                    if (_options.NoSelfDelete) args.Add("/NO_SELF_DELETE");

                    ProcessStartInfo psi = new ProcessStartInfo();
                    psi.FileName = Application.ExecutablePath;
                    psi.Arguments = string.Join(" ", args.ToArray());
                    psi.Verb = "runas";
                    psi.UseShellExecute = true;
                    Process.Start(psi);
                    Close();
                    return;
                }
                catch (Win32Exception wex)
                {
                    if (wex.NativeErrorCode == 1223)
                    {
                        _lblStatus.ForeColor = Color.FromArgb(146, 64, 14);
                        _lblStatus.Text = "已取消管理员授权，无法卸载受保护目录。";
                        return;
                    }
                    MessageBox.Show("无法请求管理员权限：" + wex.Message, Constants.WindowTitle, MessageBoxButtons.OK, MessageBoxIcon.Error);
                    return;
                }
            }

            List<Process> running = UninstallerCore.FindRunningProcessesInDir(validDir);
            bool hasRunning = running.Count > 0;
            foreach (Process p in running) p.Dispose();

            if (!skipConfirm && hasRunning)
            {
                DialogResult dr = MessageBox.Show(
                    "检测到目标目录中的 DevMemo 正在运行。\n点击「是」将自动关闭程序并继续卸载。",
                    Constants.WindowTitle,
                    MessageBoxButtons.YesNo,
                    MessageBoxIcon.Question);
                if (dr != DialogResult.Yes)
                {
                    return;
                }
            }

            SetBusyState(true);
            string selfExePath = Path.GetFullPath(Application.ExecutablePath);
            string shortcutOverride = _options.ShortcutDirOverride;
            bool noRegistry = _options.NoRegistry;
            bool noSelfDelete = _options.NoSelfDelete;

            Thread worker = new Thread(delegate()
            {
                try
                {
                    UninstallResult result = UninstallerCore.ExecuteUninstall(
                        validDir,
                        purgeData,
                        shortcutOverride,
                        noRegistry,
                        noSelfDelete,
                        selfExePath,
                        SafeUpdateStatus,
                        SafeUpdatePercent);

                    BeginInvoke(new Action(delegate()
                    {
                        _uninstalling = false;
                        _completed = true;
                        _progressBar.Value = 100;
                        _lblStatus.ForeColor = Color.FromArgb(6, 95, 70);
                        _lblStatus.Text = purgeData
                            ? "卸载完成！程序文件与本地数据已清理。"
                            : "卸载完成！程序已移除，本地数据已完整保留。";
                        _btnPrimary.Text = "完成";
                        _btnPrimary.BackColor = Color.FromArgb(37, 99, 235);
                        _btnPrimary.Enabled = true;
                        _btnCancel.Visible = false;
                        if (result.Warnings.Count > 0)
                        {
                            MessageBox.Show(
                                "卸载已完成，但存在以下提示：\n\n" + string.Join("\n", result.Warnings.ToArray()),
                                Constants.WindowTitle,
                                MessageBoxButtons.OK,
                                MessageBoxIcon.Information);
                        }
                    }));
                }
                catch (Exception ex)
                {
                    BeginInvoke(new Action(delegate()
                    {
                        SetBusyState(false);
                        _lblStatus.ForeColor = Color.FromArgb(185, 28, 28);
                        _lblStatus.Text = "卸载失败：" + ex.Message;
                        MessageBox.Show("卸载过程中发生错误：\n\n" + ex.Message, Constants.WindowTitle, MessageBoxButtons.OK, MessageBoxIcon.Error);
                    }));
                }
            });
            worker.IsBackground = true;
            worker.Start();
        }

        private void SafeUpdateStatus(string text)
        {
            if (IsDisposed || !IsHandleCreated) return;
            try
            {
                BeginInvoke(new Action(delegate()
                {
                    if (!IsDisposed) _lblStatus.Text = text;
                }));
            }
            catch
            {
                // Ignore if form is closing.
            }
        }

        private void SafeUpdatePercent(int value)
        {
            if (IsDisposed || !IsHandleCreated) return;
            try
            {
                BeginInvoke(new Action(delegate()
                {
                    if (!IsDisposed) _progressBar.Value = Math.Max(0, Math.Min(100, value));
                }));
            }
            catch
            {
                // Ignore if form is closing.
            }
        }

        private void SetBusyState(bool busy)
        {
            _uninstalling = busy;
            _chkPurgeData.Enabled = !busy;
            _btnPrimary.Enabled = !busy;
            _btnCancel.Enabled = !busy;
        }

        private void OnCancelClick(object sender, EventArgs e)
        {
            if (_uninstalling) return;
            Close();
        }

        private void OnFormClosingHandler(object sender, FormClosingEventArgs e)
        {
            if (_uninstalling)
            {
                e.Cancel = true;
                MessageBox.Show("正在卸载中，请等待当前操作完成。", Constants.WindowTitle, MessageBoxButtons.OK, MessageBoxIcon.Information);
            }
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                if (_headerIconBmp != null)
                {
                    _headerIconBmp.Dispose();
                    _headerIconBmp = null;
                }
                if (_appIcon != null)
                {
                    _appIcon.Dispose();
                    _appIcon = null;
                }
            }
            base.Dispose(disposing);
        }
    }
}

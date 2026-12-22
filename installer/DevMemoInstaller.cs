using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("DevMemo · 开发备忘录 安装向导")]
[assembly: AssemblyDescription("DevMemo · 开发备忘录 version_1.0.0-a Windows 一键安装与升级程序")]
[assembly: AssemblyProduct("DevMemo · 开发备忘录")]
[assembly: AssemblyVersion("1.0.0.0")]
[assembly: AssemblyFileVersion("1.0.0.0")]

namespace DevMemoInstaller
{
    internal static class Constants
    {
        public const string AppDisplayName = "DevMemo · 开发备忘录";
        public const string AppFolderName = "DevMemo";
        public const string AppVersion = "version_1.0.0-a";
        public const int AppSchemaVersion = 2;
        public const string WindowTitle = "DevMemo · 开发备忘录 version_1.0.0-a 安装向导";
        public const string AppExeName = "DevMemo.exe";
        public const string UninstallerExeName = "Uninstall.exe";
        public const string VersionFileName = "devmemo-version.json";
        public const string ShortcutFileName = "DevMemo · 开发备忘录.lnk";
        public const string UninstallShortcutFileName = "卸载 DevMemo.lnk";
        public const string ShortcutDescription = "DevMemo · 开发备忘录 version_1.0.0-a";
        public const string RegistrySubKey = @"Software\DevMemo";
        public const string UninstallRegistrySubKey = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\DevMemo";
        public const string RegistryValueInstallDir = "InstallDir";
        public const string RegistryValueVersion = "Version";
        public const string RegistryValueUninstallExe = "UninstallExe";
        public const string PayloadResourceName = "DevMemoPayload.zip";
        public const string IconResourceName = "DevMemoIcon.png";
        public const string DataFolderName = "data";
        public const string Publisher = "DevMemo";
    }

    internal enum InstallCompatibility
    {
        FreshInstall,
        Upgrade,
        SameVersion,
        IncompatibleDowngrade
    }

    internal sealed class ParsedAppVersion
    {
        public string Raw;
        public int Major;
        public int Minor;
        public int Patch;
        public string Prerelease;
    }

    internal sealed class ExistingInstallInfo
    {
        public bool Exists;
        public string VersionText;
        public bool IsLegacyUnknown;
        public InstallCompatibility Compatibility;
    }

    internal sealed class InstallerOptions
    {
        public bool Silent;
        public string InstallDir;
        public bool NoDesktop;
        public bool NoLaunch;
        public bool ElevatedAutoStart;
        public string ShortcutDirOverride;
        public string DesktopDirOverride;
        public bool InvalidArgument;
        public string ErrorMessage;
    }

    internal sealed class InstallConfig
    {
        public string InstallDir;
        public bool CreateDesktopShortcut;
        public bool CreateStartMenuShortcut;
        public string DesktopShortcutDir;
    }

    internal sealed class InstallResult
    {
        public bool WasUpgrade;
        public int ExtractedFiles;
        public int SkippedDataEntries;
        public string InstalledExePath;
        public bool RegistryWritten;
        public string RegistryWarning;
        public List<string> CreatedShortcuts = new List<string>();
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

            InstallerOptions options = ParseArguments(args);
            if (options.InvalidArgument)
            {
                if (options.Silent)
                {
                    WriteStderr("[DevMemoInstaller] 参数错误: " + options.ErrorMessage);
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
            using (InstallerForm form = new InstallerForm(options))
            {
                Application.Run(form);
            }
            return 0;
        }

        private static bool IsKnownFlag(string arg)
        {
            if (string.IsNullOrEmpty(arg)) return false;
            return arg.Equals("/S", StringComparison.OrdinalIgnoreCase)
                || arg.Equals("--silent", StringComparison.OrdinalIgnoreCase)
                || arg.Equals("/NODESKTOP", StringComparison.OrdinalIgnoreCase)
                || arg.Equals("/NOLAUNCH", StringComparison.OrdinalIgnoreCase)
                || arg.Equals("/ELEVATED_AUTOSTART", StringComparison.OrdinalIgnoreCase)
                || arg.StartsWith("/D=", StringComparison.OrdinalIgnoreCase)
                || arg.StartsWith("/SHORTCUT_DIR=", StringComparison.OrdinalIgnoreCase)
                || arg.StartsWith("/DESKTOP=", StringComparison.OrdinalIgnoreCase);
        }

        private static string CollectOptionValue(string[] args, ref int index, int prefixLength, out bool hasValue)
        {
            string first = args[index].Substring(prefixLength);
            List<string> parts = new List<string>();
            if (first.Length > 0)
            {
                parts.Add(first);
            }
            while (index + 1 < args.Length && !IsKnownFlag(args[index + 1]))
            {
                index++;
                parts.Add(args[index]);
            }
            string combined = string.Join(" ", parts.ToArray()).Trim();
            if (combined.Length >= 2 && combined.StartsWith("\"", StringComparison.Ordinal) && combined.EndsWith("\"", StringComparison.Ordinal))
            {
                combined = combined.Substring(1, combined.Length - 2).Trim();
            }
            hasValue = combined.Length > 0;
            return combined;
        }

        private static InstallerOptions ParseArguments(string[] args)
        {
            InstallerOptions opts = new InstallerOptions();
            if (args == null) return opts;

            for (int i = 0; i < args.Length; i++)
            {
                string arg = args[i] ?? string.Empty;
                if (arg.Equals("/S", StringComparison.OrdinalIgnoreCase) || arg.Equals("--silent", StringComparison.OrdinalIgnoreCase))
                {
                    opts.Silent = true;
                }
                else if (arg.Equals("/NODESKTOP", StringComparison.OrdinalIgnoreCase))
                {
                    opts.NoDesktop = true;
                }
                else if (arg.Equals("/NOLAUNCH", StringComparison.OrdinalIgnoreCase))
                {
                    opts.NoLaunch = true;
                }
                else if (arg.Equals("/ELEVATED_AUTOSTART", StringComparison.OrdinalIgnoreCase))
                {
                    opts.ElevatedAutoStart = true;
                }
                else if (arg.StartsWith("/D=", StringComparison.OrdinalIgnoreCase))
                {
                    bool hasValue;
                    string value = CollectOptionValue(args, ref i, 3, out hasValue);
                    if (!hasValue)
                    {
                        opts.InvalidArgument = true;
                        opts.ErrorMessage = "/D= 参数未指定安装目录。";
                        return opts;
                    }
                    opts.InstallDir = value;
                }
                else if (arg.StartsWith("/SHORTCUT_DIR=", StringComparison.OrdinalIgnoreCase))
                {
                    bool hasValue;
                    string value = CollectOptionValue(args, ref i, 14, out hasValue);
                    if (!hasValue)
                    {
                        opts.InvalidArgument = true;
                        opts.ErrorMessage = "/SHORTCUT_DIR= 参数未指定目录。";
                        return opts;
                    }
                    opts.ShortcutDirOverride = value;
                }
                else if (arg.StartsWith("/DESKTOP=", StringComparison.OrdinalIgnoreCase))
                {
                    bool hasValue;
                    string value = CollectOptionValue(args, ref i, 9, out hasValue);
                    if (!hasValue)
                    {
                        opts.InvalidArgument = true;
                        opts.ErrorMessage = "/DESKTOP= 参数未指定目录。";
                        return opts;
                    }
                    opts.DesktopDirOverride = value;
                }
            }
            return opts;
        }

        private static int RunSilent(InstallerOptions options)
        {
            try
            {
                string rawDir = string.IsNullOrEmpty(options.InstallDir)
                    ? InstallerCore.GetDefaultInstallDir()
                    : options.InstallDir;

                string validationError;
                string targetDir = InstallerCore.ValidateAndNormalizeInstallDir(rawDir, out validationError);
                if (targetDir == null)
                {
                    WriteStderr("[DevMemoInstaller] " + validationError);
                    return 2;
                }

                // R5: Unidirectional version compatibility guard — refuse downgrade over a newer installed version.
                ExistingInstallInfo existing = InstallerCore.DetectExistingInstallation(targetDir);
                if (existing.Compatibility == InstallCompatibility.IncompatibleDowngrade)
                {
                    WriteStderr(
                        "[DevMemoInstaller] 拒绝降级覆盖：检测到目标目录已安装更高版本（" +
                        existing.VersionText +
                        "），当前安装包版本为 " +
                        Constants.AppVersion +
                        "。旧版不兼容新版，请更换目录或先卸载高版本。");
                    return 3;
                }

                List<Process> running = InstallerCore.FindRunningProcessesInDir(targetDir);
                if (running.Count > 0)
                {
                    InstallerCore.TerminateProcessesAndWait(running);
                }

                string customShortcutDir = !string.IsNullOrEmpty(options.ShortcutDirOverride)
                    ? options.ShortcutDirOverride
                    : options.DesktopDirOverride;

                InstallConfig config = new InstallConfig();
                config.InstallDir = targetDir;
                config.CreateDesktopShortcut = !options.NoDesktop;
                config.DesktopShortcutDir = customShortcutDir;
                // Only touch the real Start Menu when no custom shortcut dir override is used.
                config.CreateStartMenuShortcut = !options.NoDesktop && string.IsNullOrEmpty(customShortcutDir);

                InstallResult result = InstallerCore.ExecuteInstall(config, null, null);
                if (!result.RegistryWritten && !string.IsNullOrEmpty(result.RegistryWarning))
                {
                    WriteStderr("[DevMemoInstaller] 警告: " + result.RegistryWarning);
                }
                return 0;
            }
            catch (Exception ex)
            {
                WriteStderr("[DevMemoInstaller] 静默安装失败: " + ex.Message);
                return 1;
            }
        }

        private static void WriteStderr(string message)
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

    internal static class InstallerCore
    {
        private static readonly Regex AppVersionRegex = new Regex(
            @"^(?:version_|v)?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$",
            RegexOptions.IgnoreCase | RegexOptions.Compiled);

        private static readonly Regex JsonAppVersionRegex = new Regex(
            "\"appVersion\"\\s*:\\s*\"([^\"]+)\"",
            RegexOptions.IgnoreCase | RegexOptions.Compiled);

        private static readonly Regex JsonPackageVersionRegex = new Regex(
            "\"version\"\\s*:\\s*\"([^\"]+)\"",
            RegexOptions.IgnoreCase | RegexOptions.Compiled);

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

        public static string QuoteArg(string value)
        {
            if (string.IsNullOrEmpty(value)) return "\"\"";
            if (value.IndexOfAny(new char[] { ' ', '\t', '"' }) < 0) return value;
            return "\"" + value.TrimEnd('\\') + "\"";
        }

        private static string TryReadStoredInstallDir(RegistryKey root)
        {
            try
            {
                using (RegistryKey key = root.OpenSubKey(Constants.RegistrySubKey, false))
                {
                    if (key != null)
                    {
                        string stored = key.GetValue(Constants.RegistryValueInstallDir) as string;
                        if (!string.IsNullOrEmpty(stored) && stored.Trim().Length > 0)
                        {
                            string candidate = stored.Trim();
                            if (Directory.Exists(candidate) && IsExistingInstallation(candidate))
                            {
                                return candidate;
                            }
                        }
                    }
                }
            }
            catch
            {
                // Ignore registry read failures.
            }
            return null;
        }

        public static string GetDefaultInstallDir()
        {
            // Only reuse a historical path when it actually exists and contains an existing DevMemo installation.
            string hklmDir = TryReadStoredInstallDir(Registry.LocalMachine);
            if (!string.IsNullOrEmpty(hklmDir)) return hklmDir;

            string hkcuDir = TryReadStoredInstallDir(Registry.CurrentUser);
            if (!string.IsNullOrEmpty(hkcuDir)) return hkcuDir;

            string programFiles = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
            if (string.IsNullOrEmpty(programFiles))
            {
                programFiles = @"C:\Program Files";
            }
            return Path.Combine(programFiles, Constants.AppFolderName);
        }

        public static string AppendAppFolderIfNeeded(string selectedPath)
        {
            if (string.IsNullOrEmpty(selectedPath) || selectedPath.Trim().Length == 0)
            {
                return selectedPath;
            }

            string normalized;
            try
            {
                normalized = Path.GetFullPath(selectedPath.Trim());
            }
            catch
            {
                return selectedPath.Trim();
            }

            string root = Path.GetPathRoot(normalized);
            string trimmed = normalized.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
            bool isDriveRoot = !string.IsNullOrEmpty(root) &&
                string.Equals(trimmed, root.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar), StringComparison.OrdinalIgnoreCase);

            if (!isDriveRoot)
            {
                string leaf = Path.GetFileName(trimmed);
                if (string.Equals(leaf, Constants.AppFolderName, StringComparison.OrdinalIgnoreCase))
                {
                    return trimmed;
                }
            }

            // Do not append when user explicitly picked a folder already holding DevMemo.exe
            if (Directory.Exists(normalized) && File.Exists(Path.Combine(normalized, Constants.AppExeName)))
            {
                return isDriveRoot ? normalized : trimmed;
            }

            return Path.Combine(normalized, Constants.AppFolderName);
        }

        public static string ValidateAndNormalizeInstallDir(string rawDir, out string errorMessage)
        {
            errorMessage = null;
            if (string.IsNullOrEmpty(rawDir) || rawDir.Trim().Length == 0)
            {
                errorMessage = "请输入有效的安装目录。";
                return null;
            }

            string normalized;
            try
            {
                normalized = Path.GetFullPath(rawDir.Trim());
            }
            catch (Exception ex)
            {
                errorMessage = "安装目录路径无效：" + ex.Message;
                return null;
            }

            string root = Path.GetPathRoot(normalized);
            if (!string.IsNullOrEmpty(root) &&
                string.Equals(
                    normalized.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar),
                    root.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar),
                    StringComparison.OrdinalIgnoreCase))
            {
                errorMessage = "不能直接安装到磁盘根目录，请选择一个子文件夹（例如 C:\\Program Files\\DevMemo）。";
                return null;
            }

            return normalized.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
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

        public static bool IsExistingInstallation(string rawDir)
        {
            string error;
            string normalized = ValidateAndNormalizeInstallDir(rawDir, out error);
            if (normalized == null || !Directory.Exists(normalized))
            {
                return false;
            }
            string exePath = Path.Combine(normalized, Constants.AppExeName);
            string versionFile = Path.Combine(normalized, Constants.VersionFileName);
            string pkgJson = Path.Combine(Path.Combine(Path.Combine(normalized, "resources"), "app"), "package.json");
            string dataDir = Path.Combine(normalized, Constants.DataFolderName);
            return File.Exists(exePath) || File.Exists(versionFile) || File.Exists(pkgJson) || Directory.Exists(dataDir);
        }

        public static ParsedAppVersion ParseAppVersion(string raw)
        {
            if (string.IsNullOrEmpty(raw)) return null;
            string trimmed = raw.Trim();
            if (trimmed.Length == 0) return null;

            Match m = AppVersionRegex.Match(trimmed);
            if (!m.Success) return null;

            int major;
            int minor;
            int patch;
            if (!int.TryParse(m.Groups[1].Value, out major) ||
                !int.TryParse(m.Groups[2].Value, out minor) ||
                !int.TryParse(m.Groups[3].Value, out patch))
            {
                return null;
            }

            string pre = m.Groups[4].Success && m.Groups[4].Value.Length > 0 ? m.Groups[4].Value : null;
            ParsedAppVersion parsed = new ParsedAppVersion();
            parsed.Raw = trimmed;
            parsed.Major = major;
            parsed.Minor = minor;
            parsed.Patch = patch;
            parsed.Prerelease = pre;
            return parsed;
        }

        private static bool IsAllDigits(string text)
        {
            if (string.IsNullOrEmpty(text)) return false;
            for (int i = 0; i < text.Length; i++)
            {
                if (text[i] < '0' || text[i] > '9') return false;
            }
            return true;
        }

        private static int ComparePrereleaseSegments(string a, string b)
        {
            string[] segA = a.Split('.');
            string[] segB = b.Split('.');
            int maxLen = Math.Max(segA.Length, segB.Length);
            for (int i = 0; i < maxLen; i++)
            {
                if (i >= segA.Length) return -1;
                if (i >= segB.Length) return 1;

                string partA = segA[i];
                string partB = segB[i];
                bool numA = IsAllDigits(partA);
                bool numB = IsAllDigits(partB);

                if (numA && numB)
                {
                    int valA;
                    int valB;
                    if (int.TryParse(partA, out valA) && int.TryParse(partB, out valB))
                    {
                        if (valA < valB) return -1;
                        if (valA > valB) return 1;
                        continue;
                    }
                }
                if (numA && !numB) return -1;
                if (!numA && numB) return 1;

                int cmp = string.Compare(partA, partB, StringComparison.OrdinalIgnoreCase);
                if (cmp < 0) return -1;
                if (cmp > 0) return 1;
            }
            return 0;
        }

        public static int? CompareAppVersion(string a, string b)
        {
            ParsedAppVersion pa = ParseAppVersion(a);
            ParsedAppVersion pb = ParseAppVersion(b);
            if (pa == null || pb == null) return null;

            if (pa.Major != pb.Major) return pa.Major < pb.Major ? -1 : 1;
            if (pa.Minor != pb.Minor) return pa.Minor < pb.Minor ? -1 : 1;
            if (pa.Patch != pb.Patch) return pa.Patch < pb.Patch ? -1 : 1;

            if (pa.Prerelease == null && pb.Prerelease == null) return 0;
            if (pa.Prerelease == null) return 1;
            if (pb.Prerelease == null) return -1;

            return ComparePrereleaseSegments(pa.Prerelease, pb.Prerelease);
        }

        private static string TryReadVersionFromRegistry(RegistryKey root, string normalizedTargetDir)
        {
            try
            {
                using (RegistryKey key = root.OpenSubKey(Constants.RegistrySubKey, false))
                {
                    if (key == null) return null;
                    string storedDir = key.GetValue(Constants.RegistryValueInstallDir) as string;
                    if (string.IsNullOrEmpty(storedDir)) return null;
                    string normStored = Path.GetFullPath(storedDir.Trim())
                        .TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
                    if (!string.Equals(normStored, normalizedTargetDir, StringComparison.OrdinalIgnoreCase))
                    {
                        return null;
                    }
                    string ver = key.GetValue(Constants.RegistryValueVersion) as string;
                    return !string.IsNullOrEmpty(ver) ? ver.Trim() : null;
                }
            }
            catch
            {
                return null;
            }
        }

        private static string TryReadInstalledVersionText(string normalizedTargetDir)
        {
            // 1. devmemo-version.json
            string versionFile = Path.Combine(normalizedTargetDir, Constants.VersionFileName);
            if (File.Exists(versionFile))
            {
                try
                {
                    string json = File.ReadAllText(versionFile, Encoding.UTF8);
                    Match m = JsonAppVersionRegex.Match(json);
                    if (m.Success && m.Groups[1].Value.Trim().Length > 0)
                    {
                        return m.Groups[1].Value.Trim();
                    }
                }
                catch
                {
                    // Fall through to legacy probes.
                }
            }

            // 2. resources\app\package.json (supports v0.0.1-a / b / c installations)
            string pkgJson = Path.Combine(Path.Combine(Path.Combine(normalizedTargetDir, "resources"), "app"), "package.json");
            if (File.Exists(pkgJson))
            {
                try
                {
                    string json = File.ReadAllText(pkgJson, Encoding.UTF8);
                    Match m = JsonPackageVersionRegex.Match(json);
                    if (m.Success && m.Groups[1].Value.Trim().Length > 0)
                    {
                        return m.Groups[1].Value.Trim();
                    }
                }
                catch
                {
                    // Fall through to registry probe.
                }
            }

            // 3. Registry HKLM / HKCU (only when InstallDir matches targetDir)
            string hklmVer = TryReadVersionFromRegistry(Registry.LocalMachine, normalizedTargetDir);
            if (!string.IsNullOrEmpty(hklmVer)) return hklmVer;

            string hkcuVer = TryReadVersionFromRegistry(Registry.CurrentUser, normalizedTargetDir);
            if (!string.IsNullOrEmpty(hkcuVer)) return hkcuVer;

            return null;
        }

        public static ExistingInstallInfo DetectExistingInstallation(string rawDir)
        {
            ExistingInstallInfo info = new ExistingInstallInfo();
            info.Compatibility = InstallCompatibility.FreshInstall;

            string error;
            string normalized = ValidateAndNormalizeInstallDir(rawDir, out error);
            if (normalized == null || !Directory.Exists(normalized))
            {
                return info;
            }

            if (!IsExistingInstallation(normalized))
            {
                return info;
            }

            info.Exists = true;
            string versionText = TryReadInstalledVersionText(normalized);
            if (string.IsNullOrEmpty(versionText))
            {
                info.VersionText = "旧版本";
                info.IsLegacyUnknown = true;
                info.Compatibility = InstallCompatibility.Upgrade;
                return info;
            }

            info.VersionText = versionText;
            int? cmp = CompareAppVersion(versionText, Constants.AppVersion);
            if (!cmp.HasValue)
            {
                info.IsLegacyUnknown = true;
                info.Compatibility = InstallCompatibility.Upgrade;
            }
            else if (cmp.Value < 0)
            {
                info.Compatibility = InstallCompatibility.Upgrade;
            }
            else if (cmp.Value == 0)
            {
                info.Compatibility = InstallCompatibility.SameVersion;
            }
            else
            {
                info.Compatibility = InstallCompatibility.IncompatibleDowngrade;
            }
            return info;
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
                    // Skip processes whose MainModule cannot be queried.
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
                            proc.WaitForExit(5000);
                        }
                    }
                    catch
                    {
                        // Ignore if already disposed/exited.
                    }
                }

                Thread.Sleep(300);
            }
            finally
            {
                foreach (Process proc in processes)
                {
                    try
                    {
                        proc.Dispose();
                    }
                    catch
                    {
                        // Ignore disposal errors.
                    }
                }
            }
        }

        private static long CalculateProgramSizeKB(string targetDir)
        {
            long totalBytes = 0;
            try
            {
                string[] topFiles = Directory.GetFiles(targetDir);
                foreach (string file in topFiles)
                {
                    try { totalBytes += new FileInfo(file).Length; } catch { }
                }

                string[] topDirs = Directory.GetDirectories(targetDir);
                foreach (string dir in topDirs)
                {
                    if (IsTopLevelDataName(Path.GetFileName(dir))) continue;
                    try
                    {
                        string[] nested = Directory.GetFiles(dir, "*", SearchOption.AllDirectories);
                        foreach (string file in nested)
                        {
                            try { totalBytes += new FileInfo(file).Length; } catch { }
                        }
                    }
                    catch
                    {
                        // Ignore unreadable subdirs.
                    }
                }
            }
            catch
            {
                // Ignore size estimation errors.
            }
            return totalBytes / 1024;
        }

        private static void WriteVersionMetadataFile(string targetDir)
        {
            string versionFile = Path.Combine(targetDir, Constants.VersionFileName);
            string installedAt = DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ssZ");
            string json = "{\n"
                + "  \"appVersion\": \"" + Constants.AppVersion + "\",\n"
                + "  \"schemaVersion\": " + Constants.AppSchemaVersion + ",\n"
                + "  \"installedAt\": \"" + installedAt + "\"\n"
                + "}\n";
            File.WriteAllText(versionFile, json, new UTF8Encoding(false));
        }

        public static InstallResult ExecuteInstall(
            InstallConfig config,
            Action<string> reportStatus,
            Action<int> reportPercent)
        {
            string targetDir = Path.GetFullPath(config.InstallDir)
                .TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
            string targetDirPrefix = EnsureTrailingSeparator(targetDir);
            string currentInstallerPath = GetCurrentExecutablePath();

            InstallResult result = new InstallResult();
            result.WasUpgrade = IsExistingInstallation(targetDir);

            Report(reportStatus, reportPercent, "正在准备安装目录...", 5);
            if (!Directory.Exists(targetDir))
            {
                Directory.CreateDirectory(targetDir);
            }

            if (result.WasUpgrade)
            {
                Report(reportStatus, reportPercent, "正在清理旧版本程序文件（完整保留 data/ 本地数据）...", 12);
                CleanOldProgramFiles(targetDir, currentInstallerPath);
            }

            Report(reportStatus, reportPercent, "正在解压新版本程序文件...", 20);
            int extracted;
            int skippedData;
            ExtractPayload(targetDir, targetDirPrefix, currentInstallerPath, reportStatus, reportPercent, out extracted, out skippedData);
            result.ExtractedFiles = extracted;
            result.SkippedDataEntries = skippedData;
            result.InstalledExePath = Path.Combine(targetDir, Constants.AppExeName);

            Report(reportStatus, reportPercent, "正在写入版本信息与卸载注册表...", 92);
            WriteVersionMetadataFile(targetDir);

            string uninstallExePath = Path.Combine(targetDir, Constants.UninstallerExeName);
            try
            {
                long estimatedSizeKb = CalculateProgramSizeKB(targetDir);
                SaveInstallAndUninstallRegistry(targetDir, result.InstalledExePath, uninstallExePath, estimatedSizeKb);
                result.RegistryWritten = true;
            }
            catch (UnauthorizedAccessException ex)
            {
                result.RegistryWritten = false;
                result.RegistryWarning = "无法写入注册表（" + ex.Message + "），已继续完成文件安装。";
            }
            catch (System.Security.SecurityException ex)
            {
                result.RegistryWritten = false;
                result.RegistryWarning = "无权限写入注册表（" + ex.Message + "），已继续完成文件安装。";
            }

            if (config.CreateDesktopShortcut)
            {
                Report(reportStatus, reportPercent, "正在创建快捷方式...", 95);
                string desktopDir = !string.IsNullOrEmpty(config.DesktopShortcutDir)
                    ? config.DesktopShortcutDir
                    : Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
                if (!string.IsNullOrEmpty(desktopDir))
                {
                    string shortcutPath = Path.Combine(desktopDir, Constants.ShortcutFileName);
                    CreateShortcut(shortcutPath, result.InstalledExePath, targetDir, Constants.ShortcutDescription);
                    result.CreatedShortcuts.Add(shortcutPath);
                }
            }

            if (config.CreateStartMenuShortcut)
            {
                Report(reportStatus, reportPercent, "正在创建开始菜单快捷方式...", 98);
                string programsDir = Environment.GetFolderPath(Environment.SpecialFolder.Programs);
                if (!string.IsNullOrEmpty(programsDir))
                {
                    // Remove legacy flat shortcut left by v0.0.1-c
                    string legacyShortcut = Path.Combine(programsDir, Constants.ShortcutFileName);
                    try
                    {
                        if (File.Exists(legacyShortcut))
                        {
                            File.Delete(legacyShortcut);
                        }
                    }
                    catch
                    {
                        // Ignore cleanup error for legacy shortcut.
                    }

                    string appMenuDir = Path.Combine(programsDir, Constants.AppFolderName);
                    string appShortcutPath = Path.Combine(appMenuDir, Constants.ShortcutFileName);
                    CreateShortcut(appShortcutPath, result.InstalledExePath, targetDir, Constants.ShortcutDescription);
                    result.CreatedShortcuts.Add(appShortcutPath);

                    if (File.Exists(uninstallExePath))
                    {
                        string uninstallShortcutPath = Path.Combine(appMenuDir, Constants.UninstallShortcutFileName);
                        CreateShortcut(uninstallShortcutPath, uninstallExePath, targetDir, "卸载 " + Constants.AppDisplayName);
                        result.CreatedShortcuts.Add(uninstallShortcutPath);
                    }
                }
            }

            Report(reportStatus, reportPercent, result.WasUpgrade ? "升级完成！本地数据（data/）已完整保留。" : "安装完成！", 100);
            return result;
        }

        private static string GetCurrentExecutablePath()
        {
            try
            {
                string loc = Assembly.GetExecutingAssembly().Location;
                if (!string.IsNullOrEmpty(loc))
                {
                    return Path.GetFullPath(loc);
                }
            }
            catch
            {
                // Ignore.
            }
            return string.Empty;
        }

        private static void Report(Action<string> reportStatus, Action<int> reportPercent, string status, int percent)
        {
            if (reportStatus != null) reportStatus(status);
            if (reportPercent != null) reportPercent(Math.Max(0, Math.Min(100, percent)));
        }

        private static bool IsTopLevelDataName(string name)
        {
            return string.Equals(name, Constants.DataFolderName, StringComparison.OrdinalIgnoreCase);
        }

        private static bool IsDataRelativePath(string entryFullName)
        {
            if (string.IsNullOrEmpty(entryFullName)) return false;
            string cleaned = entryFullName.Replace('/', '\\');
            while (cleaned.StartsWith(".\\", StringComparison.Ordinal))
            {
                cleaned = cleaned.Substring(2);
            }
            cleaned = cleaned.TrimStart('\\');
            if (cleaned.Length == 0) return false;
            int slashIndex = cleaned.IndexOf('\\');
            string topSegment = slashIndex >= 0 ? cleaned.Substring(0, slashIndex) : cleaned;
            return IsTopLevelDataName(topSegment);
        }

        private static void CleanOldProgramFiles(string targetDir, string currentInstallerPath)
        {
            string[] subDirs = Directory.GetDirectories(targetDir);
            foreach (string dir in subDirs)
            {
                string name = Path.GetFileName(dir);
                // STRICT WHITELIST: never touch data/ directory (case-insensitive).
                if (IsTopLevelDataName(name))
                {
                    continue;
                }
                DeleteDirectoryWithRetry(dir);
            }

            string[] files = Directory.GetFiles(targetDir);
            foreach (string file in files)
            {
                string fullPath = Path.GetFullPath(file);
                if (!string.IsNullOrEmpty(currentInstallerPath) &&
                    string.Equals(fullPath, currentInstallerPath, StringComparison.OrdinalIgnoreCase))
                {
                    continue;
                }
                DeleteFileWithRetry(fullPath);
            }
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
                        throw new IOException("无法清理旧版本目录：" + dirPath + "（" + ex.Message + "）", ex);
                    }
                    Thread.Sleep(300);
                }
            }
        }

        private static void ClearReadOnlyRecursive(string dirPath)
        {
            string[] files = Directory.GetFiles(dirPath);
            foreach (string file in files)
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

            string[] subDirs = Directory.GetDirectories(dirPath);
            foreach (string subDir in subDirs)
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
                        throw new IOException("无法清理旧版本文件：" + filePath + "（" + ex.Message + "）", ex);
                    }
                    Thread.Sleep(300);
                }
            }
        }

        private static void ExtractPayload(
            string targetDir,
            string targetDirPrefix,
            string currentInstallerPath,
            Action<string> reportStatus,
            Action<int> reportPercent,
            out int extractedFiles,
            out int skippedDataEntries)
        {
            extractedFiles = 0;
            skippedDataEntries = 0;

            Assembly asm = Assembly.GetExecutingAssembly();
            using (Stream resStream = asm.GetManifestResourceStream(Constants.PayloadResourceName))
            {
                if (resStream == null)
                {
                    throw new InvalidOperationException("安装包内嵌资源 " + Constants.PayloadResourceName + " 缺失，请重新构建安装包。");
                }

                using (ZipArchive archive = new ZipArchive(resStream, ZipArchiveMode.Read, false))
                {
                    int totalEntries = archive.Entries.Count;
                    int processed = 0;
                    int lastReportedPercent = 20;
                    Stopwatch uiTimer = Stopwatch.StartNew();

                    foreach (ZipArchiveEntry entry in archive.Entries)
                    {
                        processed++;
                        string rawEntryName = entry.FullName;

                        // STRICT WHITELIST: never extract or overwrite anything inside data/ (case-insensitive).
                        if (IsDataRelativePath(rawEntryName))
                        {
                            skippedDataEntries++;
                            continue;
                        }

                        string relativePath = rawEntryName.Replace('/', '\\');
                        while (relativePath.StartsWith(".\\", StringComparison.Ordinal))
                        {
                            relativePath = relativePath.Substring(2);
                        }
                        relativePath = relativePath.TrimStart('\\');
                        if (relativePath.Length == 0)
                        {
                            continue;
                        }

                        bool isDirectory = rawEntryName.EndsWith("/", StringComparison.Ordinal) || rawEntryName.EndsWith("\\", StringComparison.Ordinal);
                        string destPath = Path.GetFullPath(Path.Combine(targetDir, relativePath));

                        // Guard against Zip Slip path traversal.
                        if (!destPath.StartsWith(targetDirPrefix, StringComparison.OrdinalIgnoreCase))
                        {
                            throw new InvalidOperationException("检测到非法压缩包路径，已中止解压：" + rawEntryName);
                        }

                        if (isDirectory)
                        {
                            if (!Directory.Exists(destPath))
                            {
                                Directory.CreateDirectory(destPath);
                            }
                            continue;
                        }

                        if (!string.IsNullOrEmpty(currentInstallerPath) &&
                            string.Equals(destPath, currentInstallerPath, StringComparison.OrdinalIgnoreCase))
                        {
                            continue;
                        }

                        string parentDir = Path.GetDirectoryName(destPath);
                        if (!string.IsNullOrEmpty(parentDir) && !Directory.Exists(parentDir))
                        {
                            Directory.CreateDirectory(parentDir);
                        }

                        ExtractEntryWithRetry(entry, destPath);
                        extractedFiles++;

                        int percent = totalEntries > 0 ? 20 + (int)((processed * 70L) / totalEntries) : 90;
                        if (percent > lastReportedPercent || uiTimer.ElapsedMilliseconds >= 80 || processed == totalEntries)
                        {
                            lastReportedPercent = percent;
                            uiTimer.Restart();
                            Report(reportStatus, reportPercent, "正在解压 (" + processed + "/" + totalEntries + ")：" + Path.GetFileName(destPath), percent);
                        }
                    }
                }
            }
        }

        private static void ExtractEntryWithRetry(ZipArchiveEntry entry, string destPath)
        {
            const int maxAttempts = 5;
            for (int attempt = 1; attempt <= maxAttempts; attempt++)
            {
                try
                {
                    if (File.Exists(destPath))
                    {
                        FileAttributes attrs = File.GetAttributes(destPath);
                        if ((attrs & FileAttributes.ReadOnly) == FileAttributes.ReadOnly)
                        {
                            File.SetAttributes(destPath, attrs & ~FileAttributes.ReadOnly);
                        }
                    }
                    entry.ExtractToFile(destPath, true);
                    return;
                }
                catch (Exception ex)
                {
                    if (attempt == maxAttempts || (!(ex is IOException) && !(ex is UnauthorizedAccessException)))
                    {
                        throw new IOException("无法写入文件：" + destPath + "（" + ex.Message + "）", ex);
                    }
                    Thread.Sleep(250);
                }
            }
        }

        private static void SaveInstallAndUninstallRegistry(
            string installDir,
            string appExePath,
            string uninstallExePath,
            long estimatedSizeKb)
        {
            if (IsAdministrator())
            {
                try
                {
                    WriteInstallAndUninstallRegistryToRoot(
                        Registry.LocalMachine,
                        "HKLM",
                        installDir,
                        appExePath,
                        uninstallExePath,
                        estimatedSizeKb);
                    return;
                }
                catch (UnauthorizedAccessException)
                {
                    // Fall back to HKCU when HKLM is blocked by security policy or restricted token.
                }
                catch (System.Security.SecurityException)
                {
                    // Fall back to HKCU when HKLM is blocked by security policy or restricted token.
                }
            }

            WriteInstallAndUninstallRegistryToRoot(
                Registry.CurrentUser,
                "HKCU",
                installDir,
                appExePath,
                uninstallExePath,
                estimatedSizeKb);
        }

        private static void WriteInstallAndUninstallRegistryToRoot(
            RegistryKey root,
            string rootName,
            string installDir,
            string appExePath,
            string uninstallExePath,
            long estimatedSizeKb)
        {
            using (RegistryKey key = root.CreateSubKey(Constants.RegistrySubKey))
            {
                if (key == null)
                {
                    throw new InvalidOperationException("无法写入注册表键 " + rootName + "\\" + Constants.RegistrySubKey);
                }
                key.SetValue(Constants.RegistryValueInstallDir, installDir, RegistryValueKind.String);
                key.SetValue(Constants.RegistryValueVersion, Constants.AppVersion, RegistryValueKind.String);
                key.SetValue(Constants.RegistryValueUninstallExe, uninstallExePath, RegistryValueKind.String);
            }

            using (RegistryKey uKey = root.CreateSubKey(Constants.UninstallRegistrySubKey))
            {
                if (uKey == null)
                {
                    throw new InvalidOperationException("无法写入卸载注册表键 " + rootName + "\\" + Constants.UninstallRegistrySubKey);
                }
                uKey.SetValue("DisplayName", Constants.AppDisplayName, RegistryValueKind.String);
                uKey.SetValue("DisplayVersion", Constants.AppVersion, RegistryValueKind.String);
                uKey.SetValue("Publisher", Constants.Publisher, RegistryValueKind.String);
                uKey.SetValue("InstallLocation", installDir, RegistryValueKind.String);
                uKey.SetValue("DisplayIcon", appExePath + ",0", RegistryValueKind.String);
                uKey.SetValue("UninstallString", "\"" + uninstallExePath + "\"", RegistryValueKind.String);
                uKey.SetValue("QuietUninstallString", "\"" + uninstallExePath + "\" /S", RegistryValueKind.String);
                uKey.SetValue("NoModify", 1, RegistryValueKind.DWord);
                uKey.SetValue("NoRepair", 1, RegistryValueKind.DWord);
                uKey.SetValue("EstimatedSize", (int)Math.Max(0, Math.Min(int.MaxValue, estimatedSizeKb)), RegistryValueKind.DWord);
            }
        }

        public static void CreateShortcut(string shortcutPath, string targetPath, string workingDir, string description)
        {
            string parentDir = Path.GetDirectoryName(shortcutPath);
            if (!string.IsNullOrEmpty(parentDir) && !Directory.Exists(parentDir))
            {
                Directory.CreateDirectory(parentDir);
            }

            Type shellType = Type.GetTypeFromProgID("WScript.Shell");
            if (shellType == null)
            {
                throw new InvalidOperationException("无法获取 WScript.Shell COM 组件，无法创建快捷方式。");
            }

            object shell = Activator.CreateInstance(shellType);
            try
            {
                object shortcut = shellType.InvokeMember(
                    "CreateShortcut",
                    BindingFlags.InvokeMethod,
                    null,
                    shell,
                    new object[] { shortcutPath });
                try
                {
                    Type shortcutType = shortcut.GetType();
                    shortcutType.InvokeMember("TargetPath", BindingFlags.SetProperty, null, shortcut, new object[] { targetPath });
                    shortcutType.InvokeMember("WorkingDirectory", BindingFlags.SetProperty, null, shortcut, new object[] { workingDir });
                    shortcutType.InvokeMember("Description", BindingFlags.SetProperty, null, shortcut, new object[] { description });
                    shortcutType.InvokeMember("IconLocation", BindingFlags.SetProperty, null, shortcut, new object[] { targetPath + ",0" });
                    shortcutType.InvokeMember("Save", BindingFlags.InvokeMethod, null, shortcut, null);
                }
                finally
                {
                    if (Marshal.IsComObject(shortcut))
                    {
                        Marshal.ReleaseComObject(shortcut);
                    }
                }
            }
            finally
            {
                if (Marshal.IsComObject(shell))
                {
                    Marshal.ReleaseComObject(shell);
                }
            }
        }

        public static void LaunchApp(string exePath, string workingDir)
        {
            ProcessStartInfo psi = new ProcessStartInfo();
            psi.FileName = exePath;
            psi.WorkingDirectory = workingDir;
            psi.UseShellExecute = true;
            Process.Start(psi);
        }
    }

    internal sealed class InstallerForm : Form
    {
        private readonly InstallerOptions _options;
        private readonly TextBox _txtInstallDir;
        private readonly Button _btnBrowse;
        private readonly Panel _bannerPanel;
        private readonly Label _lblBanner;
        private readonly CheckBox _chkDesktopShortcut;
        private readonly CheckBox _chkLaunchAfter;
        private readonly Label _lblStatus;
        private readonly ProgressBar _progressBar;
        private readonly Label _lblTip;
        private readonly Button _btnPrimary;
        private readonly Button _btnCancel;

        private Icon _appIcon;
        private Bitmap _headerIconBmp;
        private ExistingInstallInfo _currentDetection;
        private bool _installing;
        private bool _completed;
        private string _installedExePath;
        private string _installedDir;

        public InstallerForm(InstallerOptions options)
        {
            _options = options;

            Text = Constants.WindowTitle;
            FormBorderStyle = FormBorderStyle.FixedDialog;
            MaximizeBox = false;
            MinimizeBox = true;
            StartPosition = FormStartPosition.CenterScreen;
            AutoScaleDimensions = new SizeF(96F, 96F);
            AutoScaleMode = AutoScaleMode.Dpi;
            BackColor = Color.FromArgb(248, 250, 252);
            Font = new Font("Microsoft YaHei UI", 9F, FontStyle.Regular);
            ClientSize = new Size(560, 416);

            _appIcon = LoadAssociatedIcon();
            if (_appIcon != null)
            {
                Icon = _appIcon;
            }
            _headerIconBmp = LoadHeaderIconBitmap();

            // Header panel
            Panel headerPanel = new Panel();
            headerPanel.Dock = DockStyle.Top;
            headerPanel.Height = 86;
            headerPanel.BackColor = Color.FromArgb(30, 58, 138);
            headerPanel.Paint += OnHeaderPaint;

            Label lblTitle = new Label();
            lblTitle.Text = Constants.AppDisplayName;
            lblTitle.Font = new Font("Microsoft YaHei UI", 16F, FontStyle.Bold);
            lblTitle.ForeColor = Color.White;
            lblTitle.BackColor = Color.Transparent;
            lblTitle.AutoSize = true;
            lblTitle.Location = new Point(80, 17);

            Label lblVersionBadge = new Label();
            lblVersionBadge.Text = Constants.AppVersion;
            lblVersionBadge.Font = new Font("Microsoft YaHei UI", 8.5F, FontStyle.Bold);
            lblVersionBadge.ForeColor = Color.FromArgb(219, 234, 254);
            lblVersionBadge.BackColor = Color.FromArgb(37, 99, 235);
            lblVersionBadge.Padding = new Padding(8, 2, 8, 2);
            lblVersionBadge.AutoSize = true;
            lblVersionBadge.Location = new Point(338, 23);

            Label lblSubtitle = new Label();
            lblSubtitle.Text = "本地优先的树形待办与 Markdown 段落记录桌面应用 · 安装与覆盖升级向导";
            lblSubtitle.Font = new Font("Microsoft YaHei UI", 8.5F, FontStyle.Regular);
            lblSubtitle.ForeColor = Color.FromArgb(191, 219, 254);
            lblSubtitle.BackColor = Color.Transparent;
            lblSubtitle.AutoSize = true;
            lblSubtitle.Location = new Point(82, 52);

            headerPanel.Controls.Add(lblTitle);
            headerPanel.Controls.Add(lblVersionBadge);
            headerPanel.Controls.Add(lblSubtitle);
            lblTitle.SizeChanged += delegate
            {
                lblVersionBadge.Left = lblTitle.Right + 10;
                lblVersionBadge.Top = lblTitle.Top + Math.Max(0, (lblTitle.Height - lblVersionBadge.Height) / 2);
            };
            headerPanel.Resize += delegate
            {
                lblVersionBadge.Left = lblTitle.Right + 10;
                lblVersionBadge.Top = lblTitle.Top + Math.Max(0, (lblTitle.Height - lblVersionBadge.Height) / 2);
            };

            // Body container
            Panel bodyPanel = new Panel();
            bodyPanel.Location = new Point(24, 102);
            bodyPanel.Size = new Size(512, 244);
            bodyPanel.BackColor = Color.White;
            bodyPanel.Paint += OnCardPaint;

            Label lblDirTitle = new Label();
            lblDirTitle.Text = "安装目录";
            lblDirTitle.Font = new Font("Microsoft YaHei UI", 9.5F, FontStyle.Bold);
            lblDirTitle.ForeColor = Color.FromArgb(15, 23, 42);
            lblDirTitle.AutoSize = true;
            lblDirTitle.Location = new Point(18, 16);

            _txtInstallDir = new TextBox();
            _txtInstallDir.Location = new Point(18, 42);
            _txtInstallDir.Size = new Size(382, 26);
            _txtInstallDir.Font = new Font("Microsoft YaHei UI", 9.5F, FontStyle.Regular);
            _txtInstallDir.TextChanged += OnInstallDirChanged;

            _btnBrowse = new Button();
            _btnBrowse.Text = "浏览...";
            _btnBrowse.Location = new Point(408, 40);
            _btnBrowse.Size = new Size(86, 28);
            _btnBrowse.FlatStyle = FlatStyle.System;
            _btnBrowse.Click += OnBrowseClick;

            _bannerPanel = new Panel();
            _bannerPanel.Location = new Point(18, 76);
            _bannerPanel.Size = new Size(476, 48);
            _bannerPanel.BackColor = Color.FromArgb(239, 246, 255);
            _bannerPanel.Paint += OnBannerPaint;

            _lblBanner = new Label();
            _lblBanner.Location = new Point(12, 4);
            _lblBanner.Size = new Size(452, 40);
            _lblBanner.TextAlign = ContentAlignment.MiddleLeft;
            _lblBanner.Font = new Font("Microsoft YaHei UI", 8.5F, FontStyle.Regular);
            _lblBanner.ForeColor = Color.FromArgb(30, 64, 175);
            _lblBanner.BackColor = Color.Transparent;
            _bannerPanel.Controls.Add(_lblBanner);

            _chkDesktopShortcut = new CheckBox();
            _chkDesktopShortcut.Text = "创建桌面快捷方式（同时创建开始菜单目录与卸载入口）";
            _chkDesktopShortcut.AutoSize = true;
            _chkDesktopShortcut.Location = new Point(18, 134);
            _chkDesktopShortcut.ForeColor = Color.FromArgb(30, 41, 59);
            _chkDesktopShortcut.Checked = !options.NoDesktop;

            _chkLaunchAfter = new CheckBox();
            _chkLaunchAfter.Text = "安装完成后立即启动 DevMemo";
            _chkLaunchAfter.AutoSize = true;
            _chkLaunchAfter.Location = new Point(18, 160);
            _chkLaunchAfter.ForeColor = Color.FromArgb(30, 41, 59);
            _chkLaunchAfter.Checked = !options.NoLaunch;

            _lblStatus = new Label();
            _lblStatus.Text = "准备就绪。";
            _lblStatus.Location = new Point(18, 189);
            _lblStatus.Size = new Size(476, 20);
            _lblStatus.AutoEllipsis = true;
            _lblStatus.ForeColor = Color.FromArgb(71, 85, 105);
            _lblStatus.Font = new Font("Microsoft YaHei UI", 8.75F, FontStyle.Regular);

            _progressBar = new ProgressBar();
            _progressBar.Location = new Point(18, 212);
            _progressBar.Size = new Size(476, 18);
            _progressBar.Minimum = 0;
            _progressBar.Maximum = 100;
            _progressBar.Value = 0;
            _progressBar.Style = ProgressBarStyle.Continuous;

            bodyPanel.Controls.Add(lblDirTitle);
            bodyPanel.Controls.Add(_txtInstallDir);
            bodyPanel.Controls.Add(_btnBrowse);
            bodyPanel.Controls.Add(_bannerPanel);
            bodyPanel.Controls.Add(_chkDesktopShortcut);
            bodyPanel.Controls.Add(_chkLaunchAfter);
            bodyPanel.Controls.Add(_lblStatus);
            bodyPanel.Controls.Add(_progressBar);

            // Footer panel
            Panel footerLine = new Panel();
            footerLine.Location = new Point(0, 360);
            footerLine.Size = new Size(560, 1);
            footerLine.BackColor = Color.FromArgb(226, 232, 240);

            _lblTip = new Label();
            _lblTip.Font = new Font("Microsoft YaHei UI", 8.1F, FontStyle.Regular);
            _lblTip.ForeColor = Color.FromArgb(100, 116, 139);
            _lblTip.AutoSize = false;
            _lblTip.Size = new Size(306, 30);
            _lblTip.TextAlign = ContentAlignment.MiddleLeft;
            _lblTip.Location = new Point(24, 372);

            _btnPrimary = new Button();
            _btnPrimary.Text = "立即安装";
            _btnPrimary.Location = new Point(336, 372);
            _btnPrimary.Size = new Size(110, 32);
            _btnPrimary.BackColor = Color.FromArgb(37, 99, 235);
            _btnPrimary.ForeColor = Color.White;
            _btnPrimary.FlatStyle = FlatStyle.Flat;
            _btnPrimary.FlatAppearance.BorderSize = 0;
            _btnPrimary.Font = new Font("Microsoft YaHei UI", 9F, FontStyle.Bold);
            _btnPrimary.Cursor = Cursors.Hand;
            _btnPrimary.Click += OnPrimaryClick;

            _btnCancel = new Button();
            _btnCancel.Text = "取消";
            _btnCancel.Location = new Point(454, 372);
            _btnCancel.Size = new Size(82, 32);
            _btnCancel.FlatStyle = FlatStyle.System;
            _btnCancel.Click += OnCancelClick;

            Controls.Add(headerPanel);
            Controls.Add(bodyPanel);
            Controls.Add(footerLine);
            Controls.Add(_lblTip);
            Controls.Add(_btnPrimary);
            Controls.Add(_btnCancel);

            AcceptButton = _btnPrimary;
            CancelButton = _btnCancel;

            FormClosing += OnFormClosingHandler;
            Shown += OnFormShown;

            string defaultDir = !string.IsNullOrEmpty(options.InstallDir)
                ? options.InstallDir
                : InstallerCore.GetDefaultInstallDir();
            _txtInstallDir.Text = defaultDir;
            UpdateDetectionBanner();
        }

        private void OnFormShown(object sender, EventArgs e)
        {
            if (_options.ElevatedAutoStart && !_installing && !_completed)
            {
                BeginInstallWorkflow(true);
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
                Rectangle iconRect = new Rectangle(24, 21, 44, 44);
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
            Color borderColor = (Color)(p.Tag ?? Color.FromArgb(191, 219, 254));
            using (Pen pen = new Pen(borderColor, 1))
            {
                e.Graphics.DrawRectangle(pen, 0, 0, p.Width - 1, p.Height - 1);
            }
        }

        private void OnInstallDirChanged(object sender, EventArgs e)
        {
            UpdateDetectionBanner();
        }

        private void UpdateDetectionBanner()
        {
            string validationError;
            string normalized = InstallerCore.ValidateAndNormalizeInstallDir(_txtInstallDir.Text, out validationError);
            if (normalized == null)
            {
                _currentDetection = null;
                _bannerPanel.BackColor = Color.FromArgb(254, 242, 242);
                _bannerPanel.Tag = Color.FromArgb(254, 202, 202);
                _lblBanner.ForeColor = Color.FromArgb(153, 27, 27);
                _lblBanner.Text = validationError;
                _btnPrimary.Text = "立即安装";
                _btnPrimary.BackColor = Color.FromArgb(148, 163, 184);
                _btnPrimary.Enabled = false;
                _lblTip.Text = "请选择有效的安装目录";
                _bannerPanel.Invalidate();
                return;
            }

            ExistingInstallInfo info = InstallerCore.DetectExistingInstallation(normalized);
            _currentDetection = info;

            if (info.Compatibility == InstallCompatibility.IncompatibleDowngrade)
            {
                _bannerPanel.BackColor = Color.FromArgb(254, 242, 242);
                _bannerPanel.Tag = Color.FromArgb(248, 113, 113);
                _lblBanner.ForeColor = Color.FromArgb(153, 27, 27);
                _lblBanner.Text = "检测到所选目录已安装更高版本（" + info.VersionText + "）。旧版不兼容新版，无法覆盖降级，请更换目录或先卸载高版本。";
                _btnPrimary.Text = "无法降级覆盖";
                _btnPrimary.BackColor = Color.FromArgb(148, 163, 184);
                _btnPrimary.Enabled = false;
            }
            else if (info.Compatibility == InstallCompatibility.Upgrade)
            {
                _bannerPanel.BackColor = Color.FromArgb(236, 253, 245);
                _bannerPanel.Tag = Color.FromArgb(110, 231, 183);
                _lblBanner.ForeColor = Color.FromArgb(6, 95, 70);
                _lblBanner.Text = "检测到已有旧版（" + info.VersionText + "），本次将覆盖升级至 " + Constants.AppVersion + "（新版兼容旧版，完整保留本地数据）。";
                _btnPrimary.Text = "覆盖升级";
                _btnPrimary.BackColor = Color.FromArgb(37, 99, 235);
                _btnPrimary.Enabled = !_installing;
            }
            else if (info.Compatibility == InstallCompatibility.SameVersion)
            {
                _bannerPanel.BackColor = Color.FromArgb(240, 253, 250);
                _bannerPanel.Tag = Color.FromArgb(94, 234, 212);
                _lblBanner.ForeColor = Color.FromArgb(17, 94, 89);
                _lblBanner.Text = "检测到所选目录已安装相同版本（" + Constants.AppVersion + "），继续将覆盖修复程序文件并保留本地数据。";
                _btnPrimary.Text = "覆盖修复";
                _btnPrimary.BackColor = Color.FromArgb(37, 99, 235);
                _btnPrimary.Enabled = !_installing;
            }
            else
            {
                _bannerPanel.BackColor = Color.FromArgb(239, 246, 255);
                _bannerPanel.Tag = Color.FromArgb(191, 219, 254);
                _lblBanner.ForeColor = Color.FromArgb(30, 64, 175);
                _lblBanner.Text = "将在所选目录全新安装 DevMemo · 开发备忘录 " + Constants.AppVersion + "。";
                _btnPrimary.Text = "立即安装";
                _btnPrimary.BackColor = Color.FromArgb(37, 99, 235);
                _btnPrimary.Enabled = !_installing;
            }

            if (!InstallerCore.IsAdministrator() && InstallerCore.RequiresElevationForDirectory(normalized))
            {
                _lblTip.Text = "安装到系统目录需要管理员权限 · 点击安装时将请求 UAC 授权";
            }
            else
            {
                _lblTip.Text = "当前目录可直接写入 · 升级时完整保留本地数据";
            }

            _bannerPanel.Invalidate();
        }

        private string FindNearestExistingDirectory(string rawPath)
        {
            if (string.IsNullOrEmpty(rawPath)) return null;
            string current = rawPath.Trim();
            while (!string.IsNullOrEmpty(current))
            {
                if (Directory.Exists(current))
                {
                    return current;
                }
                string parent = Path.GetDirectoryName(current);
                if (string.Equals(parent, current, StringComparison.OrdinalIgnoreCase))
                {
                    break;
                }
                current = parent;
            }
            return null;
        }

        private void OnBrowseClick(object sender, EventArgs e)
        {
            using (FolderBrowserDialog dialog = new FolderBrowserDialog())
            {
                dialog.Description = "请选择 DevMemo · 开发备忘录 的安装位置（选择后将自动追加 \\DevMemo）";
                dialog.ShowNewFolderButton = true;
                string startPath = FindNearestExistingDirectory(_txtInstallDir.Text);
                if (!string.IsNullOrEmpty(startPath))
                {
                    dialog.SelectedPath = startPath;
                }
                if (dialog.ShowDialog(this) == DialogResult.OK && !string.IsNullOrEmpty(dialog.SelectedPath))
                {
                    _txtInstallDir.Text = InstallerCore.AppendAppFolderIfNeeded(dialog.SelectedPath);
                    UpdateDetectionBanner();
                }
            }
        }

        private void OnPrimaryClick(object sender, EventArgs e)
        {
            if (_completed)
            {
                if (_chkLaunchAfter.Checked && !string.IsNullOrEmpty(_installedExePath) && File.Exists(_installedExePath))
                {
                    try
                    {
                        InstallerCore.LaunchApp(_installedExePath, _installedDir);
                    }
                    catch (Exception ex)
                    {
                        MessageBox.Show("启动 DevMemo 失败：" + ex.Message, Constants.WindowTitle, MessageBoxButtons.OK, MessageBoxIcon.Warning);
                    }
                }
                Close();
                return;
            }

            if (_installing) return;
            BeginInstallWorkflow(false);
        }

        private void BeginInstallWorkflow(bool skipConfirmDialogs)
        {
            string validationError;
            string targetDir = InstallerCore.ValidateAndNormalizeInstallDir(_txtInstallDir.Text, out validationError);
            if (targetDir == null)
            {
                MessageBox.Show(validationError, Constants.WindowTitle, MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }

            ExistingInstallInfo detection = _currentDetection ?? InstallerCore.DetectExistingInstallation(targetDir);
            if (detection.Compatibility == InstallCompatibility.IncompatibleDowngrade)
            {
                MessageBox.Show(
                    "检测到所选目录已安装更高版本（" + detection.VersionText + "）。\n旧版不兼容新版，无法覆盖降级，请更换安装目录或先卸载高版本。",
                    Constants.WindowTitle,
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error);
                return;
            }

            if (!skipConfirmDialogs && detection.Compatibility == InstallCompatibility.Upgrade)
            {
                DialogResult upgradeConfirm = MessageBox.Show(
                    "检测到目标目录已存在旧版 DevMemo（" + detection.VersionText + "）。\n\n" +
                    "是否覆盖升级至 " + Constants.AppVersion + "？\n\n" +
                    "• 新版完全兼容旧版，您的本地数据（data/）将被完整保留；\n" +
                    "• 升级完成后，旧版本程序将不兼容新版数据与备份包。",
                    Constants.WindowTitle,
                    MessageBoxButtons.YesNo,
                    MessageBoxIcon.Question);
                if (upgradeConfirm != DialogResult.Yes)
                {
                    return;
                }
            }
            else if (!skipConfirmDialogs && detection.Compatibility == InstallCompatibility.SameVersion)
            {
                DialogResult repairConfirm = MessageBox.Show(
                    "检测到目标目录已安装相同版本（" + Constants.AppVersion + "）。\n\n" +
                    "是否覆盖修复程序文件？（您的本地数据 data/ 将完整保留）",
                    Constants.WindowTitle,
                    MessageBoxButtons.YesNo,
                    MessageBoxIcon.Question);
                if (repairConfirm != DialogResult.Yes)
                {
                    return;
                }
            }

            // On-demand UAC elevation when installing into protected system directories like Program Files
            if (!InstallerCore.IsAdministrator() && InstallerCore.RequiresElevationForDirectory(targetDir))
            {
                try
                {
                    List<string> args = new List<string>();
                    args.Add("/ELEVATED_AUTOSTART");
                    args.Add("/D=" + InstallerCore.QuoteArg(targetDir));
                    if (!_chkDesktopShortcut.Checked) args.Add("/NODESKTOP");
                    if (!_chkLaunchAfter.Checked) args.Add("/NOLAUNCH");
                    if (!string.IsNullOrEmpty(_options.ShortcutDirOverride))
                    {
                        args.Add("/SHORTCUT_DIR=" + InstallerCore.QuoteArg(_options.ShortcutDirOverride));
                    }
                    if (!string.IsNullOrEmpty(_options.DesktopDirOverride))
                    {
                        args.Add("/DESKTOP=" + InstallerCore.QuoteArg(_options.DesktopDirOverride));
                    }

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
                        _lblStatus.Text = "已取消管理员授权，可重新点击安装授权或改选其他可写目录。";
                        return;
                    }
                    MessageBox.Show("无法请求管理员权限：" + wex.Message, Constants.WindowTitle, MessageBoxButtons.OK, MessageBoxIcon.Error);
                    return;
                }
            }

            List<Process> running = InstallerCore.FindRunningProcessesInDir(targetDir);
            if (!skipConfirmDialogs && running.Count > 0)
            {
                DialogResult confirm = MessageBox.Show(
                    "检测到目标目录中的 DevMemo 正在运行（共 " + running.Count + " 个进程）。\n" +
                    "是否立即关闭这些进程以继续安装/升级？\n\n" +
                    "提示：关闭进程不会影响您的 data/ 本地数据。",
                    Constants.WindowTitle,
                    MessageBoxButtons.YesNo,
                    MessageBoxIcon.Question);
                if (confirm != DialogResult.Yes)
                {
                    foreach (Process proc in running)
                    {
                        try { proc.Dispose(); } catch { }
                    }
                    return;
                }
            }

            string customShortcutDir = !string.IsNullOrEmpty(_options.ShortcutDirOverride)
                ? _options.ShortcutDirOverride
                : _options.DesktopDirOverride;

            InstallConfig config = new InstallConfig();
            config.InstallDir = targetDir;
            config.CreateDesktopShortcut = _chkDesktopShortcut.Checked;
            config.DesktopShortcutDir = customShortcutDir;
            config.CreateStartMenuShortcut = _chkDesktopShortcut.Checked && string.IsNullOrEmpty(customShortcutDir);

            SetBusyState(true);
            _progressBar.Value = 0;
            _lblStatus.ForeColor = Color.FromArgb(71, 85, 105);
            _lblStatus.Text = "正在初始化安装...";

            Thread worker = new Thread(delegate()
            {
                try
                {
                    if (running.Count > 0)
                    {
                        SafeUpdateStatus("正在关闭运行中的 DevMemo 进程...");
                        InstallerCore.TerminateProcessesAndWait(running);
                    }

                    InstallResult result = InstallerCore.ExecuteInstall(
                        config,
                        SafeUpdateStatus,
                        SafeUpdatePercent);

                    BeginInvoke(new Action(delegate()
                    {
                        _installing = false;
                        _completed = true;
                        _installedDir = targetDir;
                        _installedExePath = result.InstalledExePath;
                        _progressBar.Value = 100;
                        _lblStatus.ForeColor = result.RegistryWritten
                            ? Color.FromArgb(6, 95, 70)
                            : Color.FromArgb(146, 64, 14);
                        string doneMsg = result.WasUpgrade
                            ? "升级完成！已完整保留您的本地数据（data/）。"
                            : "安装完成！已成功安装到指定目录。";
                        if (!result.RegistryWritten && !string.IsNullOrEmpty(result.RegistryWarning))
                        {
                            doneMsg += "（注册表未写入）";
                        }
                        _lblStatus.Text = doneMsg;
                        _btnPrimary.Text = "完成";
                        _btnPrimary.BackColor = Color.FromArgb(37, 99, 235);
                        _btnPrimary.Enabled = true;
                        _btnCancel.Visible = false;
                        _chkLaunchAfter.Enabled = true;
                    }));
                }
                catch (Exception ex)
                {
                    BeginInvoke(new Action(delegate()
                    {
                        SetBusyState(false);
                        _lblStatus.ForeColor = Color.FromArgb(185, 28, 28);
                        _lblStatus.Text = "安装失败：" + ex.Message;
                        MessageBox.Show("安装过程中发生错误：\n\n" + ex.Message, Constants.WindowTitle, MessageBoxButtons.OK, MessageBoxIcon.Error);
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
                    if (!IsDisposed)
                    {
                        _lblStatus.Text = text;
                    }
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
                    if (!IsDisposed)
                    {
                        _progressBar.Value = Math.Max(0, Math.Min(100, value));
                    }
                }));
            }
            catch
            {
                // Ignore if form is closing.
            }
        }

        private void SetBusyState(bool busy)
        {
            _installing = busy;
            _txtInstallDir.Enabled = !busy;
            _btnBrowse.Enabled = !busy;
            _chkDesktopShortcut.Enabled = !busy;
            _chkLaunchAfter.Enabled = !busy;
            _btnPrimary.Enabled = !busy;
            _btnCancel.Enabled = !busy;
        }

        private void OnCancelClick(object sender, EventArgs e)
        {
            if (_installing) return;
            Close();
        }

        private void OnFormClosingHandler(object sender, FormClosingEventArgs e)
        {
            if (_installing)
            {
                e.Cancel = true;
                MessageBox.Show("正在安装中，请等待当前操作完成。", Constants.WindowTitle, MessageBoxButtons.OK, MessageBoxIcon.Information);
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

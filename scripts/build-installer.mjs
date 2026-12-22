import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');
const releaseDir = path.join(projectRoot, 'release-build');
const appDir = path.join(releaseDir, 'DevMemo-win32-x64');
const appExePath = path.join(appDir, 'DevMemo.exe');
const installerCsPath = path.join(projectRoot, 'installer', 'DevMemoInstaller.cs');
const uninstallerCsPath = path.join(projectRoot, 'installer', 'DevMemoUninstaller.cs');
const iconIcoPath = path.join(projectRoot, 'assets', 'icons', 'windows', 'DevMemo.ico');
const iconPng64Path = path.join(
  projectRoot,
  'assets',
  'icons',
  'windows',
  'PNG',
  'DevMemo_64x64.png',
);
const uninstallerExePath = path.join(releaseDir, 'Uninstall.exe');
const payloadZipPath = path.join(releaseDir, 'DevMemoPayload.zip');
const installerManifestPath = path.join(releaseDir, 'DevMemoInstaller.manifest');
const uninstallerManifestPath = path.join(releaseDir, 'DevMemoUninstaller.manifest');
const outputExeName = 'DevMemo-Setup-version_1.0.0-a.exe';
const outputExePath = path.join(releaseDir, outputExeName);
const cscPath = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe';

function createManifest(assemblyName) {
  // Keep asInvoker so previews, user-writable installs, and isolated silent tests never prompt UAC.
  // Elevation is triggered on demand (Verb = "runas") when writing to protected folders like Program Files.
  return `<?xml version="1.0" encoding="utf-8"?>
<assembly manifestVersion="1.0" xmlns="urn:schemas-microsoft-com:asm.v1">
  <assemblyIdentity version="1.0.0.0" name="${assemblyName}"/>
  <trustInfo xmlns="urn:schemas-microsoft-com:asm.v3">
    <security>
      <requestedPrivileges>
        <requestedExecutionLevel level="asInvoker" uiAccess="false" />
      </requestedPrivileges>
    </security>
  </trustInfo>
  <application xmlns="urn:schemas-microsoft-com:asm.v3">
    <windowsSettings>
      <dpiAware xmlns="http://schemas.microsoft.com/SMI/2005/WindowsSettings">true</dpiAware>
    </windowsSettings>
  </application>
  <dependency>
    <dependentAssembly>
      <assemblyIdentity
        type="win32"
        name="Microsoft.Windows.Common-Controls"
        version="6.0.0.0"
        processorArchitecture="*"
        publicKeyToken="6595b64144ccf1df"
        language="*"
      />
    </dependentAssembly>
  </dependency>
</assembly>
`;
}

function formatSize(bytes) {
  const mb = bytes / (1024 * 1024);
  return `${mb.toFixed(2)} MB (${bytes.toLocaleString('en-US')} bytes)`;
}

function createPayloadZipExcludingData(sourceDir, extraRootFilePath, destZipPath) {
  if (fs.existsSync(destZipPath)) {
    fs.unlinkSync(destZipPath);
  }

  // Use .NET ZipFile via PowerShell so UTF-8 paths work cleanly and top-level data/ is strictly excluded.
  const psScript = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$src = [System.IO.Path]::GetFullPath($env:DEVMEMO_ZIP_SRC).TrimEnd('\\', '/')
$extra = [System.IO.Path]::GetFullPath($env:DEVMEMO_EXTRA_FILE)
$dst = [System.IO.Path]::GetFullPath($env:DEVMEMO_ZIP_DST)
if (Test-Path -LiteralPath $dst) {
  Remove-Item -LiteralPath $dst -Force
}
$prefixLen = $src.Length + 1
$zip = [System.IO.Compression.ZipFile]::Open($dst, [System.IO.Compression.ZipArchiveMode]::Create)
$added = 0
$skipped = 0
try {
  $files = Get-ChildItem -LiteralPath $src -Recurse -File -Force
  foreach ($file in $files) {
    $rel = $file.FullName.Substring($prefixLen).Replace('\\', '/')
    $top = $rel.Split('/')[0]
    if ($top.Equals('data', [System.StringComparison]::OrdinalIgnoreCase)) {
      $skipped++
      continue
    }
    if ($rel.Equals('Uninstall.exe', [System.StringComparison]::OrdinalIgnoreCase)) {
      continue
    }
    [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
      $zip,
      $file.FullName,
      $rel,
      [System.IO.Compression.CompressionLevel]::Optimal
    ) | Out-Null
    $added++
  }
  if (Test-Path -LiteralPath $extra) {
    $extraName = [System.IO.Path]::GetFileName($extra)
    [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
      $zip,
      $extra,
      $extraName,
      [System.IO.Compression.CompressionLevel]::Optimal
    ) | Out-Null
    $added++
  }
} finally {
  $zip.Dispose()
}
Write-Host "[installer] Packed $added files into payload zip (including Uninstall.exe; excluded $skipped files in data/)."
`;

  execFileSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', psScript],
    {
      stdio: 'inherit',
      env: {
        ...process.env,
        DEVMEMO_ZIP_SRC: sourceDir,
        DEVMEMO_EXTRA_FILE: extraRootFilePath,
        DEVMEMO_ZIP_DST: destZipPath,
      },
    },
  );
}

function run() {
  if (process.platform !== 'win32') {
    throw new Error('构建 Windows 安装包仅支持在 Windows 环境下运行。');
  }

  if (!fs.existsSync(cscPath)) {
    throw new Error(
      `未找到 .NET Framework 64 位 C# 编译器：${cscPath}\n` +
        '请确认系统已安装 Windows 内置的 .NET Framework 4.x 运行/编译组件。',
    );
  }

  if (!fs.existsSync(appExePath)) {
    throw new Error(
      `未找到打包后的应用程序：${appExePath}\n` +
        '请先执行 npm run package 生成 release-build/DevMemo-win32-x64/。',
    );
  }

  if (!fs.existsSync(installerCsPath)) {
    throw new Error(`未找到安装程序源码：${installerCsPath}`);
  }

  if (!fs.existsSync(uninstallerCsPath)) {
    throw new Error(`未找到卸载程序源码：${uninstallerCsPath}`);
  }

  if (!fs.existsSync(iconIcoPath)) {
    throw new Error(`未找到图标文件：${iconIcoPath}`);
  }

  if (!fs.existsSync(iconPng64Path)) {
    throw new Error(`未找到 64x64 图标 PNG：${iconPng64Path}`);
  }

  fs.mkdirSync(releaseDir, { recursive: true });

  try {
    // Stage 1: compile Uninstall.exe (64-bit, with embedded Win32 icon + PNG header resource)
    fs.writeFileSync(uninstallerManifestPath, createManifest('DevMemo.Uninstaller'), 'utf8');
    console.log('[installer] 正在编译卸载程序: Uninstall.exe');
    execFileSync(
      cscPath,
      [
        '-nologo',
        '-platform:x64',
        '-target:winexe',
        '-optimize+',
        '-utf8output',
        '-codepage:65001',
        '-warn:4',
        `-win32icon:${iconIcoPath}`,
        `-win32manifest:${uninstallerManifestPath}`,
        `-out:${uninstallerExePath}`,
        `-resource:${iconPng64Path},DevMemoIcon.png`,
        '-reference:System.Windows.Forms.dll',
        '-reference:System.Drawing.dll',
        uninstallerCsPath,
      ],
      { stdio: 'inherit' },
    );

    const uninstStat = fs.statSync(uninstallerExePath);
    console.log(`[installer] Uninstall.exe 大小: ${formatSize(uninstStat.size)}`);

    // Stage 2: pack app payload (strictly excluding data/) + Uninstall.exe
    console.log('[installer] 正在打包程序文件与卸载程序（严格排除 data/ 目录）...');
    createPayloadZipExcludingData(appDir, uninstallerExePath, payloadZipPath);

    const zipStat = fs.statSync(payloadZipPath);
    console.log(`[installer] 临时载荷大小: ${formatSize(zipStat.size)}`);

    // Stage 3: compile Setup EXE (64-bit, with embedded Win32 icon + payload zip + PNG header resource)
    fs.writeFileSync(installerManifestPath, createManifest('DevMemo.Installer'), 'utf8');

    console.log(`[installer] 正在调用 csc.exe 编译安装包: ${outputExeName}`);
    execFileSync(
      cscPath,
      [
        '-nologo',
        '-platform:x64',
        '-target:winexe',
        '-optimize+',
        '-utf8output',
        '-codepage:65001',
        '-warn:4',
        `-win32icon:${iconIcoPath}`,
        `-win32manifest:${installerManifestPath}`,
        `-out:${outputExePath}`,
        `-resource:${payloadZipPath},DevMemoPayload.zip`,
        `-resource:${iconPng64Path},DevMemoIcon.png`,
        '-reference:System.Windows.Forms.dll',
        '-reference:System.Drawing.dll',
        '-reference:System.IO.Compression.dll',
        '-reference:System.IO.Compression.FileSystem.dll',
        installerCsPath,
      ],
      { stdio: 'inherit' },
    );

    const exeStat = fs.statSync(outputExePath);
    console.log('[installer] 构建成功！');
    console.log(`[installer] 产物路径: ${outputExePath}`);
    console.log(`[installer] 产物大小: ${formatSize(exeStat.size)}`);
  } finally {
    for (const tmpFile of [
      payloadZipPath,
      uninstallerExePath,
      installerManifestPath,
      uninstallerManifestPath,
    ]) {
      if (fs.existsSync(tmpFile)) {
        fs.unlinkSync(tmpFile);
        console.log(`[installer] 已清理临时文件 ${path.basename(tmpFile)}`);
      }
    }
  }
}

try {
  run();
} catch (err) {
  console.error('[installer] 构建失败:', err && err.message ? err.message : err);
  process.exit(1);
}

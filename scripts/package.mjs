import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { packager } from '@electron/packager';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');
const outDir = path.join(projectRoot, 'release-build');
const localElectronCache = path.resolve(projectRoot, '..', '.electron-cache');

async function run() {
  const distIndex = path.join(projectRoot, 'dist', 'index.html');
  const mainEntry = path.join(projectRoot, 'electron-dist', 'electron', 'main.js');
  if (!fs.existsSync(distIndex)) {
    throw new Error(`Renderer build missing: ${distIndex}. Run npm run build first.`);
  }
  if (!fs.existsSync(mainEntry)) {
    throw new Error(`Electron main build missing: ${mainEntry}. Run npm run build first.`);
  }

  fs.mkdirSync(outDir, { recursive: true });

  const options = {
    dir: projectRoot,
    name: 'DevMemo',
    platform: 'win32',
    arch: 'x64',
    out: outDir,
    overwrite: true,
    asar: false,
    prune: true,
    appVersion: '1.0.0',
    icon: path.join(projectRoot, 'assets', 'icons', 'windows', 'DevMemo.ico'),
    ignore: [
      /^\/src($|\/)/,
      /^\/electron($|\/)/,
      /^\/tests($|\/)/,
      /^\/scripts($|\/)/,
      /^\/installer($|\/)/,
      /^\/release-build($|\/)/,
      /^\/data($|\/)/,
      /^\/tsconfig.*\.json$/,
      /^\/vite\.config\.ts$/,
      /^\/\.gitignore$/,
    ],
  };

  if (fs.existsSync(localElectronCache)) {
    const subdirs = fs
      .readdirSync(localElectronCache, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => path.join(localElectronCache, d.name));
    for (const dir of subdirs) {
      const files = fs.readdirSync(dir);
      if (files.some((f) => f.endsWith('.zip') && f.includes('win32-x64'))) {
        options.electronZipDir = dir;
        break;
      }
    }
  }

  console.log('[package] Packaging DevMemo for win32-x64...');
  const appPaths = await packager(options);
  console.log('[package] Output:', appPaths);

  // Electron security hardening: disable RunAsNode fuse so ELECTRON_RUN_AS_NODE=1
  // in parent environments cannot divert DevMemo.exe into headless Node mode.
  for (const appDir of appPaths) {
    const exePath = path.join(appDir, 'DevMemo.exe');
    if (fs.existsSync(exePath)) {
      const sentinel = Buffer.from('dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX', 'utf8');
      const buf = fs.readFileSync(exePath);
      const idx = buf.indexOf(sentinel);
      if (idx >= 0) {
        const runAsNodeOffset = idx + sentinel.length + 2;
        if (buf[runAsNodeOffset] === 0x31) {
          buf[runAsNodeOffset] = 0x30; // '0' = disabled
          fs.writeFileSync(exePath, buf);
          console.log('[package] Hardened Electron RunAsNode fuse -> disabled:', exePath);
        }
      }
    }
  }
}

run().catch((err) => {
  console.error('[package] Failed:', err);
  process.exit(1);
});

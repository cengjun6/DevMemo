import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');
const srcWasm = path.join(projectRoot, 'node_modules', 'sql.js', 'dist', 'sql-wasm.wasm');
const destDir = path.join(projectRoot, 'electron-dist');
const destWasm = path.join(destDir, 'sql-wasm.wasm');

if (!fs.existsSync(srcWasm)) {
  throw new Error(`sql-wasm.wasm not found at ${srcWasm}`);
}

fs.mkdirSync(destDir, { recursive: true });
fs.copyFileSync(srcWasm, destWasm);
console.log(`[copy-wasm] Copied sql-wasm.wasm -> ${destWasm}`);

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import type { BrowserWindow } from 'electron';
import { dialog } from 'electron';
import {
  APP_VERSION,
  CURRENT_DB_SCHEMA_VERSION,
  formatTimestamp,
  type DataBackupResult,
  type DataImportResult,
} from '../../src/domain/models/types';
import { checkDataCompatibility } from '../../src/domain/services/versionUtils';
import type { AttachmentStore } from './attachmentStore';
import { SqliteStore } from './sqliteStore';

export const BACKUP_FORMAT = 'devmemo-full-backup';
export const BACKUP_SCHEMA_VERSION = CURRENT_DB_SCHEMA_VERSION;
const SQLITE_MAGIC = Buffer.from('SQLite format 3\0', 'ascii');

const ZIP_LOCAL_HEADER_SIG = 0x04034b50;
const ZIP_CENTRAL_HEADER_SIG = 0x02014b50;
const ZIP_EOCD_SIG = 0x06054b50;
const ZIP_UTF8_FLAG = 0x0800;

export interface BackupManifest {
  format: typeof BACKUP_FORMAT;
  schemaVersion: number;
  appVersion: string;
  exportedAt: number;
  projectCount: number;
  attachmentCount: number;
  dbSha256: string;
}

export interface ZipEntryInput {
  name: string;
  data: Buffer;
}

export interface ZipEntryOutput {
  name: string;
  data: Buffer;
}

export interface InspectedBackupArchive {
  manifest: BackupManifest;
  dbBytes: Buffer;
  attachmentEntries: Array<{ relativePath: string; data: Buffer }>;
}

// Precomputed standard IEEE 802.3 CRC-32 lookup table
const CRC32_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i += 1) {
  let c = i;
  for (let k = 0; k < 8; k += 1) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC32_TABLE[i] = c >>> 0;
}

export function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    crc = CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function encodeDosDateTime(timestampMs: number): { time: number; date: number } {
  const d = new Date(timestampMs);
  const year = Math.max(1980, Math.min(2107, d.getFullYear()));
  const month = d.getMonth() + 1;
  const day = d.getDate();
  const hours = d.getHours();
  const minutes = d.getMinutes();
  const seconds = Math.floor(d.getSeconds() / 2);

  const time = ((hours & 0x1f) << 11) | ((minutes & 0x3f) << 5) | (seconds & 0x1f);
  const date = (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f);
  return { time, date };
}

export function formatBackupTimestamp(timestampMs: number): string {
  const d = new Date(timestampMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(
    d.getHours(),
  )}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

export function validateZipEntryPath(rawName: string): string {
  if (!rawName || typeof rawName !== 'string') {
    throw new Error('备份包内存在空路径条目。');
  }
  if (rawName.includes('\0')) {
    throw new Error(`备份包内存在非法路径字符: ${rawName}`);
  }
  const normalized = rawName.replace(/\\/g, '/');
  if (normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) {
    throw new Error(`备份包内存在不安全的绝对路径: ${rawName}`);
  }
  const segments = normalized.split('/');
  for (const seg of segments) {
    if (seg === '..') {
      throw new Error(`备份包内存在路径穿越风险 (..): ${rawName}`);
    }
  }
  const cleaned = segments.filter((s) => s.length > 0 && s !== '.').join('/');
  if (!cleaned) {
    throw new Error(`备份包内存在非法条目路径: ${rawName}`);
  }
  return cleaned;
}

/**
 * Create a standard PKZIP archive buffer using Node's built-in zlib.
 */
export function createZipArchive(entries: ZipEntryInput[], timestampMs = Date.now()): Buffer {
  const { time, date } = encodeDosDateTime(timestampMs);
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const safeName = validateZipEntryPath(entry.name);
    const nameBuf = Buffer.from(safeName, 'utf8');
    const uncompressed = entry.data;
    const checksum = crc32(uncompressed);

    const deflated = zlib.deflateRawSync(uncompressed, { level: 6 });
    const useDeflate = deflated.length < uncompressed.length;
    const compressed = useDeflate ? deflated : uncompressed;
    const method = useDeflate ? 8 : 0;

    // Local File Header (30 bytes + filename)
    const localHeader = Buffer.allocUnsafe(30);
    localHeader.writeUInt32LE(ZIP_LOCAL_HEADER_SIG, 0);
    localHeader.writeUInt16LE(20, 4); // version needed
    localHeader.writeUInt16LE(ZIP_UTF8_FLAG, 6); // general purpose bit flag
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(time, 10);
    localHeader.writeUInt16LE(date, 12);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(uncompressed.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // extra length

    localParts.push(localHeader, nameBuf, compressed);

    // Central Directory Header (46 bytes + filename)
    const centralHeader = Buffer.allocUnsafe(46);
    centralHeader.writeUInt32LE(ZIP_CENTRAL_HEADER_SIG, 0);
    centralHeader.writeUInt16LE(20, 4); // version made by
    centralHeader.writeUInt16LE(20, 6); // version needed
    centralHeader.writeUInt16LE(ZIP_UTF8_FLAG, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(time, 12);
    centralHeader.writeUInt16LE(date, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(uncompressed.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30); // extra length
    centralHeader.writeUInt16LE(0, 32); // comment length
    centralHeader.writeUInt16LE(0, 34); // disk number start
    centralHeader.writeUInt16LE(0, 36); // internal attrs
    centralHeader.writeUInt32LE(0, 38); // external attrs
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralDirSize = centralParts.reduce((acc, part) => acc + part.length, 0);
  const eocd = Buffer.allocUnsafe(22);
  eocd.writeUInt32LE(ZIP_EOCD_SIG, 0);
  eocd.writeUInt16LE(0, 4); // disk number
  eocd.writeUInt16LE(0, 6); // disk where CD starts
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20); // comment length

  return Buffer.concat([...localParts, ...centralParts, eocd]);
}

/**
 * Parse and verify a standard PKZIP archive buffer with Zip Slip protection.
 */
export function readZipArchive(archiveBuffer: Buffer): ZipEntryOutput[] {
  if (archiveBuffer.length < 22) {
    throw new Error('无效的 ZIP 备份包：文件过小。');
  }

  // Locate End of Central Directory record
  const minOffset = Math.max(0, archiveBuffer.length - 65535 - 22);
  let eocdOffset = -1;
  for (let i = archiveBuffer.length - 22; i >= minOffset; i -= 1) {
    if (archiveBuffer.readUInt32LE(i) === ZIP_EOCD_SIG) {
      const commentLen = archiveBuffer.readUInt16LE(i + 20);
      if (i + 22 + commentLen === archiveBuffer.length) {
        eocdOffset = i;
        break;
      }
    }
  }

  if (eocdOffset < 0) {
    throw new Error('无效的 ZIP 备份包：未找到中央目录结束标记。');
  }

  const entryCount = archiveBuffer.readUInt16LE(eocdOffset + 10);
  const centralDirOffset = archiveBuffer.readUInt32LE(eocdOffset + 16);
  const entries: ZipEntryOutput[] = [];
  let cursor = centralDirOffset;

  for (let i = 0; i < entryCount; i += 1) {
    if (cursor + 46 > archiveBuffer.length) {
      throw new Error('无效的 ZIP 备份包：中央目录结构截断。');
    }
    if (archiveBuffer.readUInt32LE(cursor) !== ZIP_CENTRAL_HEADER_SIG) {
      throw new Error('无效的 ZIP 备份包：中央目录签名不匹配。');
    }

    const method = archiveBuffer.readUInt16LE(cursor + 10);
    const expectedCrc = archiveBuffer.readUInt32LE(cursor + 16);
    const compressedSize = archiveBuffer.readUInt32LE(cursor + 20);
    const uncompressedSize = archiveBuffer.readUInt32LE(cursor + 24);
    const nameLen = archiveBuffer.readUInt16LE(cursor + 28);
    const extraLen = archiveBuffer.readUInt16LE(cursor + 30);
    const commentLen = archiveBuffer.readUInt16LE(cursor + 32);
    const localHeaderOffset = archiveBuffer.readUInt32LE(cursor + 42);

    const nameStart = cursor + 46;
    const nameEnd = nameStart + nameLen;
    if (nameEnd > archiveBuffer.length) {
      throw new Error('无效的 ZIP 备份包：文件名字段越界。');
    }

    const rawName = archiveBuffer.subarray(nameStart, nameEnd).toString('utf8');
    cursor = nameEnd + extraLen + commentLen;

    // Skip directory entries
    if (rawName.endsWith('/') || rawName.endsWith('\\')) {
      continue;
    }

    const safeName = validateZipEntryPath(rawName);

    if (localHeaderOffset + 30 > archiveBuffer.length) {
      throw new Error(`无效的 ZIP 备份包：本地文件头越界 (${safeName})。`);
    }
    if (archiveBuffer.readUInt32LE(localHeaderOffset) !== ZIP_LOCAL_HEADER_SIG) {
      throw new Error(`无效的 ZIP 备份包：本地文件头签名错误 (${safeName})。`);
    }

    const localNameLen = archiveBuffer.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = archiveBuffer.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > archiveBuffer.length) {
      throw new Error(`无效的 ZIP 备份包：文件数据越界 (${safeName})。`);
    }

    const compressedSlice = archiveBuffer.subarray(dataStart, dataEnd);
    let data: Buffer;
    if (method === 0) {
      data = Buffer.from(compressedSlice);
    } else if (method === 8) {
      data = zlib.inflateRawSync(compressedSlice);
    } else {
      throw new Error(`不支持的 ZIP 压缩算法 (${method})：${safeName}`);
    }

    if (data.length !== uncompressedSize) {
      throw new Error(`备份包文件大小校验失败: ${safeName}`);
    }
    if (crc32(data) !== expectedCrc) {
      throw new Error(`备份包文件校验和 (CRC32) 失败: ${safeName}`);
    }

    entries.push({ name: safeName, data });
  }

  return entries;
}

function collectFilesRecursively(dir: string, baseDir: string, out: string[]): void {
  if (!fs.existsSync(dir)) return;
  const items = fs.readdirSync(dir, { withFileTypes: true });
  for (const item of items) {
    const fullPath = path.join(dir, item.name);
    if (item.isDirectory()) {
      collectFilesRecursively(fullPath, baseDir, out);
    } else if (item.isFile()) {
      const rel = path.relative(baseDir, fullPath).replace(/\\/g, '/');
      out.push(rel);
    }
  }
}

function sha256Hex(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function writeFileAtomically(filePath: string, data: Buffer): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  const fd = fs.openSync(tmpPath, 'w');
  try {
    fs.writeSync(fd, data);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  try {
    fs.renameSync(tmpPath, filePath);
  } catch {
    fs.copyFileSync(tmpPath, filePath);
    fs.unlinkSync(tmpPath);
  }
}

function copyDirectorySync(src: string, dest: string): void {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dest, { recursive: true });
  const entries = fs.readdirSync(src, { withFileTypes: true });
  for (const entry of entries) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirectorySync(srcPath, destPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function uniqueTimestampDir(parentDir: string, prefix: string, now: number): string {
  const baseName = `${prefix}${formatBackupTimestamp(now)}`;
  let candidate = path.join(parentDir, baseName);
  let counter = 1;
  while (fs.existsSync(candidate)) {
    candidate = path.join(parentDir, `${baseName}_${counter}`);
    counter += 1;
  }
  return candidate;
}

export class BackupService {
  constructor(
    private readonly getStore: () => SqliteStore,
    private readonly getAttachmentStore: () => AttachmentStore,
    private readonly dataDir: string,
    private readonly dbPath: string,
  ) {}

  exportArchiveToPath(outputPath: string): DataBackupResult {
    const store = this.getStore();
    const attachmentStore = this.getAttachmentStore();
    const now = Date.now();

    const dbUint8 = store.exportDatabaseBytes();
    const dbBuffer = Buffer.from(dbUint8.buffer, dbUint8.byteOffset, dbUint8.byteLength);
    const projectCount = store.listProjects().length;

    const attachmentRelPaths: string[] = [];
    collectFilesRecursively(
      attachmentStore.attachmentsDir,
      attachmentStore.dataDir,
      attachmentRelPaths,
    );
    attachmentRelPaths.sort((a, b) => a.localeCompare(b));

    const entries: ZipEntryInput[] = [];
    for (const rel of attachmentRelPaths) {
      const abs = attachmentStore.resolveSafeAttachmentPath(rel);
      entries.push({
        name: rel,
        data: fs.readFileSync(abs),
      });
    }

    const manifest: BackupManifest = {
      format: BACKUP_FORMAT,
      schemaVersion: BACKUP_SCHEMA_VERSION,
      appVersion: APP_VERSION,
      exportedAt: now,
      projectCount,
      attachmentCount: attachmentRelPaths.length,
      dbSha256: sha256Hex(dbBuffer),
    };

    const allEntries: ZipEntryInput[] = [
      { name: 'manifest.json', data: Buffer.from(JSON.stringify(manifest, null, 2), 'utf8') },
      { name: 'devmemo.db', data: dbBuffer },
      ...entries,
    ];

    const zipBuffer = createZipArchive(allEntries, now);
    writeFileAtomically(outputPath, zipBuffer);

    return {
      canceled: false,
      filePath: outputPath,
      projectCount,
      attachmentCount: attachmentRelPaths.length,
    };
  }

  async inspectBackupArchive(
    zipPath: string,
    options?: { wasmPath?: string },
  ): Promise<InspectedBackupArchive> {
    if (!fs.existsSync(zipPath)) {
      throw new Error('所选备份包文件不存在。');
    }
    const zipBuffer = fs.readFileSync(zipPath);
    const entries = readZipArchive(zipBuffer);
    const entryMap = new Map<string, Buffer>();
    for (const entry of entries) {
      entryMap.set(entry.name, entry.data);
    }

    const manifestBuf = entryMap.get('manifest.json');
    if (!manifestBuf) {
      throw new Error('备份包缺少 manifest.json 清单文件。');
    }

    let manifest: BackupManifest;
    try {
      manifest = JSON.parse(manifestBuf.toString('utf8')) as BackupManifest;
    } catch {
      throw new Error('备份包 manifest.json 不是合法的 JSON。');
    }

    if (manifest.format !== BACKUP_FORMAT) {
      throw new Error('备份包格式不匹配，不是有效的 DevMemo 全量备份包。');
    }

    const compat = checkDataCompatibility(
      manifest.schemaVersion ?? 0,
      manifest.appVersion,
      BACKUP_SCHEMA_VERSION,
      APP_VERSION,
    );
    if (!compat.compatible) {
      const label = manifest.appVersion?.trim() || `schema v${manifest.schemaVersion}`;
      throw new Error(
        `该备份包由更高版本（${label}）导出。旧版不兼容新版，请先将 DevMemo 升级至对应或更高版本后再导入。`,
      );
    }

    const dbBytes = entryMap.get('devmemo.db');
    if (!dbBytes || dbBytes.length < 16) {
      throw new Error('备份包缺少有效的 devmemo.db 数据库文件。');
    }
    if (!dbBytes.subarray(0, 16).equals(SQLITE_MAGIC)) {
      throw new Error('备份包内的 devmemo.db 不是合法的 SQLite 数据库文件。');
    }

    if (manifest.dbSha256 && sha256Hex(dbBytes) !== manifest.dbSha256.toLowerCase()) {
      throw new Error('备份包数据库 SHA-256 校验失败，文件可能已损坏。');
    }

    // Trial open in-memory to verify schema integrity
    const probeStore = await SqliteStore.openFromBuffer(
      new Uint8Array(dbBytes.buffer, dbBytes.byteOffset, dbBytes.byteLength),
      { wasmPath: options?.wasmPath, initializeSchema: false },
    );
    try {
      probeStore.verifyRequiredTables();
      probeStore.assertCompatibleSchema();
    } finally {
      probeStore.close();
    }

    // Validate all attachment entries against Zip Slip
    const attachmentEntries: Array<{ relativePath: string; data: Buffer }> = [];
    const attachmentsDirAbs = path.resolve(this.dataDir, 'attachments');
    const baseWithSep = attachmentsDirAbs.endsWith(path.sep)
      ? attachmentsDirAbs
      : attachmentsDirAbs + path.sep;

    for (const entry of entries) {
      if (entry.name === 'manifest.json' || entry.name === 'devmemo.db') {
        continue;
      }
      const safeRel = validateZipEntryPath(entry.name);
      if (!safeRel.startsWith('attachments/')) {
        continue;
      }
      const targetAbs = path.resolve(this.dataDir, safeRel);
      if (!targetAbs.startsWith(baseWithSep)) {
        throw new Error(`备份包附件路径越界: ${entry.name}`);
      }
      attachmentEntries.push({ relativePath: safeRel, data: entry.data });
    }

    return {
      manifest,
      dbBytes,
      attachmentEntries,
    };
  }

  async importArchiveFromPath(
    zipPath: string,
    options?: {
      wasmPath?: string;
      onBeforeReplace?: () => void;
      preInspected?: InspectedBackupArchive;
    },
  ): Promise<DataImportResult> {
    const inspected =
      options?.preInspected ?? (await this.inspectBackupArchive(zipPath, options));

    const now = Date.now();
    const resolvedDataDir = path.resolve(this.dataDir);
    const attachmentsDir = path.join(resolvedDataDir, 'attachments');
    const preImportBackupDir = uniqueTimestampDir(resolvedDataDir, '_pre_import_backup_', now);
    const stagingAttachmentsDir = uniqueTimestampDir(
      resolvedDataDir,
      '_attachments_staging_',
      now,
    );
    const oldAttachmentsDir = uniqueTimestampDir(resolvedDataDir, '_attachments_old_', now);

    // 1. Save a safety snapshot of current data/ before replacing anything
    fs.mkdirSync(preImportBackupDir, { recursive: true });
    if (fs.existsSync(this.dbPath)) {
      fs.copyFileSync(this.dbPath, path.join(preImportBackupDir, 'devmemo.db'));
    }
    if (fs.existsSync(attachmentsDir)) {
      copyDirectorySync(attachmentsDir, path.join(preImportBackupDir, 'attachments'));
    }

    // 2. Stage extracted attachment files
    fs.mkdirSync(stagingAttachmentsDir, { recursive: true });
    const stagingBaseWithSep = stagingAttachmentsDir.endsWith(path.sep)
      ? stagingAttachmentsDir
      : stagingAttachmentsDir + path.sep;

    try {
      for (const att of inspected.attachmentEntries) {
        const subRel = att.relativePath.replace(/^attachments\//, '');
        const destAbs = path.resolve(stagingAttachmentsDir, subRel);
        if (!destAbs.startsWith(stagingBaseWithSep)) {
          throw new Error(`附件解压路径越界: ${att.relativePath}`);
        }
        fs.mkdirSync(path.dirname(destAbs), { recursive: true });
        fs.writeFileSync(destAbs, att.data);
      }

      // 3. Close live store handle before overwriting devmemo.db
      options?.onBeforeReplace?.();

      // 4. Write new database atomically
      writeFileAtomically(this.dbPath, inspected.dbBytes);

      // 5. Swap attachments directory safely
      let movedOld = false;
      if (fs.existsSync(attachmentsDir)) {
        try {
          fs.renameSync(attachmentsDir, oldAttachmentsDir);
          movedOld = true;
        } catch {
          fs.rmSync(attachmentsDir, { recursive: true, force: true });
        }
      }

      try {
        try {
          fs.renameSync(stagingAttachmentsDir, attachmentsDir);
        } catch {
          copyDirectorySync(stagingAttachmentsDir, attachmentsDir);
          fs.rmSync(stagingAttachmentsDir, { recursive: true, force: true });
        }
        if (movedOld && fs.existsSync(oldAttachmentsDir)) {
          fs.rmSync(oldAttachmentsDir, { recursive: true, force: true });
        }
      } catch (swapErr) {
        // Roll back old attachments if swap failed
        if (movedOld && fs.existsSync(oldAttachmentsDir) && !fs.existsSync(attachmentsDir)) {
          fs.renameSync(oldAttachmentsDir, attachmentsDir);
        }
        throw swapErr;
      }
    } catch (err) {
      if (fs.existsSync(stagingAttachmentsDir)) {
        fs.rmSync(stagingAttachmentsDir, { recursive: true, force: true });
      }
      throw err;
    }

    return {
      canceled: false,
      filePath: zipPath,
      projectCount: inspected.manifest.projectCount,
      attachmentCount: inspected.attachmentEntries.length,
      preImportBackupDir,
    };
  }

  async exportAllWithDialog(window: BrowserWindow | null): Promise<DataBackupResult> {
    const defaultName = `devmemo-backup-${formatBackupTimestamp(Date.now())}.zip`;
    const dialogOptions: Electron.SaveDialogOptions = {
      title: '导出全量数据备份包',
      defaultPath: defaultName,
      filters: [{ name: 'DevMemo 数据备份包 (*.zip)', extensions: ['zip'] }],
    };

    const saveResult = window
      ? await dialog.showSaveDialog(window, dialogOptions)
      : await dialog.showSaveDialog(dialogOptions);

    if (saveResult.canceled || !saveResult.filePath) {
      return { canceled: true };
    }

    try {
      return this.exportArchiveToPath(saveResult.filePath);
    } catch (err) {
      return {
        canceled: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async importAllWithDialog(
    window: BrowserWindow | null,
    options?: { wasmPath?: string; onBeforeReplace?: () => void },
  ): Promise<DataImportResult> {
    const openOptions: Electron.OpenDialogOptions = {
      title: '选择 DevMemo 全量数据备份包',
      properties: ['openFile'],
      filters: [{ name: 'DevMemo 数据备份包 (*.zip)', extensions: ['zip'] }],
    };

    const openResult = window
      ? await dialog.showOpenDialog(window, openOptions)
      : await dialog.showOpenDialog(openOptions);

    if (openResult.canceled || openResult.filePaths.length === 0) {
      return { canceled: true };
    }

    const zipPath = openResult.filePaths[0];
    let inspected: InspectedBackupArchive;
    try {
      inspected = await this.inspectBackupArchive(zipPath, { wasmPath: options?.wasmPath });
    } catch (err) {
      return {
        canceled: false,
        filePath: zipPath,
        error: err instanceof Error ? err.message : String(err),
      };
    }

    const msgOptions: Electron.MessageBoxOptions = {
      type: 'warning',
      title: '确认导入全量备份',
      message: '即将使用所选备份包覆盖当前设备本地数据',
      detail: [
        `备份版本：${inspected.manifest.appVersion || '未知'}`,
        `导出时间：${formatTimestamp(inspected.manifest.exportedAt)}`,
        `项目数量：${inspected.manifest.projectCount}`,
        `图片数量：${inspected.attachmentEntries.length}`,
        '',
        '导入前将自动在本地 data/ 目录保留一份安全快照（_pre_import_backup_*）。确认继续吗？',
      ].join('\n'),
      buttons: ['取消', '确认覆盖导入'],
      defaultId: 0,
      cancelId: 0,
    };

    const confirm = window
      ? await dialog.showMessageBox(window, msgOptions)
      : await dialog.showMessageBox(msgOptions);

    if (confirm.response !== 1) {
      return { canceled: true };
    }

    try {
      return await this.importArchiveFromPath(zipPath, {
        wasmPath: options?.wasmPath,
        onBeforeReplace: options?.onBeforeReplace,
        preInspected: inspected,
      });
    } catch (err) {
      return {
        canceled: false,
        filePath: zipPath,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
}

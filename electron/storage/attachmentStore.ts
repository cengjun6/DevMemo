import fs from 'node:fs';
import path from 'node:path';
import { generateId, type StoragePathsInfo } from '../../src/domain/models/types';

export const ALLOWED_IMAGE_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.bmp',
]);

const EXT_TO_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
};

const MIME_TO_EXT: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'image/bmp': '.bmp',
};

export function mimeFromExtension(ext: string): string {
  return EXT_TO_MIME[ext.toLowerCase()] ?? 'application/octet-stream';
}

export function extensionFromMimeOrName(mimeType: string, fileName: string): string {
  const fromName = path.extname(fileName).toLowerCase();
  if (ALLOWED_IMAGE_EXTENSIONS.has(fromName)) {
    return fromName;
  }
  const fromMime = MIME_TO_EXT[mimeType.toLowerCase()];
  if (fromMime) {
    return fromMime;
  }
  return '.png';
}

function isDirectoryWritable(dir: string): boolean {
  try {
    fs.mkdirSync(dir, { recursive: true });
    const probe = path.join(dir, `.devmemo-write-probe-${process.pid}-${Date.now()}`);
    fs.writeFileSync(probe, 'ok', 'utf8');
    fs.unlinkSync(probe);
    return true;
  } catch {
    return false;
  }
}

export function resolvePortableStoragePaths(params: {
  isPackaged: boolean;
  execPath: string;
  devProjectRoot: string;
  userDataPath: string;
}): StoragePathsInfo {
  const primaryDataDir = params.isPackaged
    ? path.join(path.dirname(params.execPath), 'data')
    : path.join(params.devProjectRoot, 'data');

  let dataDir = primaryDataDir;
  let usedFallback = false;

  if (!isDirectoryWritable(primaryDataDir)) {
    dataDir = path.join(params.userDataPath, 'data');
    fs.mkdirSync(dataDir, { recursive: true });
    usedFallback = true;
  }

  const attachmentsDir = path.join(dataDir, 'attachments');
  fs.mkdirSync(attachmentsDir, { recursive: true });

  return {
    dataDir,
    dbPath: path.join(dataDir, 'devmemo.db'),
    attachmentsDir,
    isPackaged: params.isPackaged,
    usedFallback,
  };
}

export interface SavedAttachmentFile {
  id: string;
  fileName: string;
  relativePath: string;
  mimeType: string;
  fileSize: number;
  absolutePath: string;
}

export class AttachmentStore {
  public readonly dataDir: string;
  public readonly attachmentsDir: string;

  constructor(dataDir: string) {
    this.dataDir = path.resolve(dataDir);
    this.attachmentsDir = path.join(this.dataDir, 'attachments');
    fs.mkdirSync(this.attachmentsDir, { recursive: true });
  }

  private ensureProjectDir(projectId: string): string {
    const safeProjectId = projectId.replace(/[^a-zA-Z0-9_-]/g, '');
    if (!safeProjectId) {
      throw new Error('Invalid project id for attachment directory.');
    }
    const dir = path.join(this.attachmentsDir, safeProjectId);
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  copyFromSourceFile(projectId: string, sourceFilePath: string): SavedAttachmentFile {
    const ext = path.extname(sourceFilePath).toLowerCase();
    if (!ALLOWED_IMAGE_EXTENSIONS.has(ext)) {
      throw new Error(`不支持的图片格式: ${ext || '未知'}`);
    }
    const stat = fs.statSync(sourceFilePath);
    if (!stat.isFile()) {
      throw new Error('选中的附件不是有效文件。');
    }

    const id = generateId();
    const safeProjectDir = this.ensureProjectDir(projectId);
    const storedName = `${id}${ext}`;
    const destAbsolute = path.join(safeProjectDir, storedName);
    fs.copyFileSync(sourceFilePath, destAbsolute);

    const safeProjectId = path.basename(safeProjectDir);
    const relativePath = `attachments/${safeProjectId}/${storedName}`;

    return {
      id,
      fileName: path.basename(sourceFilePath),
      relativePath,
      mimeType: mimeFromExtension(ext),
      fileSize: stat.size,
      absolutePath: destAbsolute,
    };
  }

  saveFromBuffer(
    projectId: string,
    fileName: string,
    mimeType: string,
    data: Uint8Array,
  ): SavedAttachmentFile {
    const ext = extensionFromMimeOrName(mimeType, fileName);
    const id = generateId();
    const safeProjectDir = this.ensureProjectDir(projectId);
    const storedName = `${id}${ext}`;
    const destAbsolute = path.join(safeProjectDir, storedName);
    const buffer = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    fs.writeFileSync(destAbsolute, buffer);

    const safeProjectId = path.basename(safeProjectDir);
    const relativePath = `attachments/${safeProjectId}/${storedName}`;
    const finalFileName = fileName && fileName.trim() ? path.basename(fileName.trim()) : `pasted-${id.slice(0, 8)}${ext}`;

    return {
      id,
      fileName: finalFileName,
      relativePath,
      mimeType: mimeFromExtension(ext),
      fileSize: buffer.byteLength,
      absolutePath: destAbsolute,
    };
  }

  resolveSafeAttachmentPath(relativePath: string): string {
    const normalized = relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
    if (normalized.includes('..') || !normalized.startsWith('attachments/')) {
      throw new Error(`Unsafe attachment relative path: ${relativePath}`);
    }
    const resolved = path.resolve(this.dataDir, normalized);
    const baseWithSep = this.attachmentsDir.endsWith(path.sep)
      ? this.attachmentsDir
      : this.attachmentsDir + path.sep;
    if (!resolved.startsWith(baseWithSep)) {
      throw new Error(`Attachment path escaped storage root: ${relativePath}`);
    }
    return resolved;
  }

  readAsDataUrl(relativePath: string, mimeType: string): string | null {
    try {
      const absPath = this.resolveSafeAttachmentPath(relativePath);
      if (!fs.existsSync(absPath)) return null;
      const bytes = fs.readFileSync(absPath);
      const effectiveMime = mimeType || mimeFromExtension(path.extname(absPath));
      return `data:${effectiveMime};base64,${bytes.toString('base64')}`;
    } catch {
      return null;
    }
  }

  copyToExportDir(relativePath: string, destFilePath: string): boolean {
    try {
      const absPath = this.resolveSafeAttachmentPath(relativePath);
      if (!fs.existsSync(absPath)) return false;
      fs.mkdirSync(path.dirname(destFilePath), { recursive: true });
      fs.copyFileSync(absPath, destFilePath);
      return true;
    } catch {
      return false;
    }
  }

  removePhysicalFile(relativePath: string): void {
    try {
      const absPath = this.resolveSafeAttachmentPath(relativePath);
      if (fs.existsSync(absPath)) {
        fs.unlinkSync(absPath);
      }
    } catch {
      // Ignore cleanup errors for missing or already removed files
    }
  }
}

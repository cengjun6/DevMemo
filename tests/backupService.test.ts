import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AttachmentStore } from '../electron/storage/attachmentStore';
import {
  BACKUP_FORMAT,
  BACKUP_SCHEMA_VERSION,
  BackupService,
  createZipArchive,
  readZipArchive,
  validateZipEntryPath,
} from '../electron/storage/backupService';
import { SqliteStore } from '../electron/storage/sqliteStore';
import { APP_VERSION, CURRENT_DB_SCHEMA_VERSION } from '../src/domain/models/types';

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

describe('BackupService (pure TS PKZIP)', () => {
  let tmpDir: string;
  let srcDataDir: string;
  let srcDbPath: string;
  let srcStore: SqliteStore;
  let srcAttStore: AttachmentStore;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'devmemo-backup-test-'));
    srcDataDir = path.join(tmpDir, 'source', 'data');
    srcDbPath = path.join(srcDataDir, 'devmemo.db');
    srcStore = await SqliteStore.open(srcDbPath);
    srcAttStore = new AttachmentStore(srcDataDir);
  });

  afterEach(() => {
    try {
      srcStore.close();
    } catch {
      // ignore
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('round-trips UTF-8 filenames and binary payloads through createZipArchive/readZipArchive', () => {
    const entries = [
      { name: 'manifest.json', data: Buffer.from('{"ok":true}', 'utf8') },
      { name: 'attachments/项目甲/截图示例.png', data: TINY_PNG },
    ];
    const zipped = createZipArchive(entries);
    const extracted = readZipArchive(zipped);
    expect(extracted).toHaveLength(2);
    expect(extracted[0].name).toBe('manifest.json');
    expect(extracted[0].data.toString('utf8')).toBe('{"ok":true}');
    expect(extracted[1].name).toBe('attachments/项目甲/截图示例.png');
    expect(extracted[1].data.equals(TINY_PNG)).toBe(true);
  });

  it('blocks Zip Slip path traversal and absolute paths', () => {
    expect(() => validateZipEntryPath('../evil.txt')).toThrow();
    expect(() => validateZipEntryPath('attachments/../../devmemo.db')).toThrow();
    expect(() => validateZipEntryPath('/etc/passwd')).toThrow();
    expect(() => validateZipEntryPath('C:\\Windows\\System32\\cmd.exe')).toThrow();
    expect(() => validateZipEntryPath('bad\0name.png')).toThrow();
  });

  it('exports full database + attachments and imports cleanly into another data directory with pre-import backup', async () => {
    const proj = srcStore.createProject({ title: '迁移项目', description: '含待办笔记与图片' });
    const todo = srcStore.createTodo({ projectId: proj.id, content: '导出待办' });
    const note = srcStore.createNoteParagraph({ projectId: proj.id, content: '导出笔记内容' });
    srcStore.setNoteParagraphArchived(note.id, true);
    srcStore.updateProjectLastTab(proj.id, 'note');
    const saved = srcAttStore.saveFromBuffer(proj.id, 'screenshot.png', 'image/png', TINY_PNG);
    srcStore.createAttachment({
      id: saved.id,
      projectId: proj.id,
      todoId: todo.id,
      fileName: saved.fileName,
      relativePath: saved.relativePath,
      mimeType: saved.mimeType,
      fileSize: saved.fileSize,
    });

    const backupZipPath = path.join(tmpDir, 'exports', 'full-backup.zip');
    const exportSvc = new BackupService(
      () => srcStore,
      () => srcAttStore,
      srcDataDir,
      srcDbPath,
    );
    const exportRes = exportSvc.exportArchiveToPath(backupZipPath);
    expect(exportRes.canceled).toBe(false);
    expect(exportRes.projectCount).toBe(1);
    expect(exportRes.attachmentCount).toBe(1);
    expect(fs.existsSync(backupZipPath)).toBe(true);

    // Prepare destination directory with existing data
    const dstDataDir = path.join(tmpDir, 'target', 'data');
    const dstDbPath = path.join(dstDataDir, 'devmemo.db');
    let dstStore: SqliteStore | null = await SqliteStore.open(dstDbPath);
    const oldProj = dstStore.createProject({ title: '覆盖前旧项目' });
    const dstAttStore = new AttachmentStore(dstDataDir);

    const importSvc = new BackupService(
      () => dstStore!,
      () => dstAttStore,
      dstDataDir,
      dstDbPath,
    );

    const importRes = await importSvc.importArchiveFromPath(backupZipPath, {
      onBeforeReplace: () => {
        dstStore?.close();
        dstStore = null;
      },
    });
    expect(importRes.canceled).toBe(false);
    expect(importRes.projectCount).toBe(1);
    expect(importRes.attachmentCount).toBe(1);
    expect(importRes.preImportBackupDir).toBeTruthy();
    expect(fs.existsSync(path.join(importRes.preImportBackupDir!, 'devmemo.db'))).toBe(true);

    // Reopen target DB and verify restored data + attachment file
    const reopened = await SqliteStore.open(dstDbPath);
    try {
      expect(reopened.getProject(oldProj.id)).toBeNull();
      const restoredProj = reopened.getProject(proj.id);
      expect(restoredProj?.title).toBe('迁移项目');
      expect(restoredProj?.lastTab).toBe('note');
      expect(reopened.listTodosByProject(proj.id).map((t) => t.content)).toEqual(['导出待办']);
      const restoredNotes = reopened.listNoteParagraphsByProject(proj.id);
      expect(restoredNotes).toHaveLength(1);
      expect(restoredNotes[0].content).toBe('导出笔记内容');
      expect(restoredNotes[0].isArchived).toBe(true);

      const restoredAttPath = dstAttStore.resolveSafeAttachmentPath(saved.relativePath);
      expect(fs.existsSync(restoredAttPath)).toBe(true);
      expect(fs.readFileSync(restoredAttPath).equals(TINY_PNG)).toBe(true);
    } finally {
      reopened.close();
    }

    // Pre-import safety snapshot still preserves the old project
    const preBackupDb = await SqliteStore.open(
      path.join(importRes.preImportBackupDir!, 'devmemo.db'),
    );
    try {
      expect(preBackupDb.getProject(oldProj.id)?.title).toBe('覆盖前旧项目');
    } finally {
      preBackupDb.close();
    }
  });

  it('rejects tampered SHA-256, invalid format, and non-SQLite databases', async () => {
    const svc = new BackupService(
      () => srcStore,
      () => srcAttStore,
      srcDataDir,
      srcDbPath,
    );

    const badFormatZip = path.join(tmpDir, 'bad-format.zip');
    fs.writeFileSync(
      badFormatZip,
      createZipArchive([
        { name: 'manifest.json', data: Buffer.from(JSON.stringify({ format: 'wrong' }), 'utf8') },
        { name: 'devmemo.db', data: Buffer.from('not-a-db') },
      ]),
    );
    await expect(svc.inspectBackupArchive(badFormatZip)).rejects.toThrow(/格式/);

    const badMagicZip = path.join(tmpDir, 'bad-magic.zip');
    fs.writeFileSync(
      badMagicZip,
      createZipArchive([
        {
          name: 'manifest.json',
          data: Buffer.from(
            JSON.stringify({ format: BACKUP_FORMAT, schemaVersion: 1, appVersion: 'v' }),
            'utf8',
          ),
        },
        { name: 'devmemo.db', data: Buffer.from('this is definitely not sqlite 3 binary data') },
      ]),
    );
    await expect(svc.inspectBackupArchive(badMagicZip)).rejects.toThrow(/SQLite/);

    const validDb = Buffer.from(srcStore.exportDatabaseBytes());
    const badShaZip = path.join(tmpDir, 'bad-sha.zip');
    fs.writeFileSync(
      badShaZip,
      createZipArchive([
        {
          name: 'manifest.json',
          data: Buffer.from(
            JSON.stringify({
              format: BACKUP_FORMAT,
              schemaVersion: 1,
              appVersion: 'v',
              dbSha256: '0'.repeat(64),
            }),
            'utf8',
          ),
        },
        { name: 'devmemo.db', data: validDb },
      ]),
    );
    await expect(svc.inspectBackupArchive(badShaZip)).rejects.toThrow(/SHA-256/);
  });

  it('writes current schemaVersion/appVersion manifest, accepts legacy v0.0.1-c backup, and rejects future backups', async () => {
    srcStore.createProject({ title: '兼容测试项目' });
    const svc = new BackupService(
      () => srcStore,
      () => srcAttStore,
      srcDataDir,
      srcDbPath,
    );

    // 1. Exported manifest uses version_1.0.0-a & schemaVersion = 2
    const currentZipPath = path.join(tmpDir, 'current-backup.zip');
    svc.exportArchiveToPath(currentZipPath);
    const inspectedCurrent = await svc.inspectBackupArchive(currentZipPath);
    expect(inspectedCurrent.manifest.appVersion).toBe(APP_VERSION);
    expect(inspectedCurrent.manifest.schemaVersion).toBe(CURRENT_DB_SCHEMA_VERSION);
    expect(BACKUP_SCHEMA_VERSION).toBe(2);

    // 2. Legacy v0.0.1-c backup (schemaVersion = 1, appVersion = version_0.0.1-c) is accepted
    const validDb = Buffer.from(srcStore.exportDatabaseBytes());
    const dbSha256 = crypto.createHash('sha256').update(validDb).digest('hex');
    const legacyZip = path.join(tmpDir, 'legacy-v001c.zip');
    fs.writeFileSync(
      legacyZip,
      createZipArchive([
        {
          name: 'manifest.json',
          data: Buffer.from(
            JSON.stringify({
              format: BACKUP_FORMAT,
              schemaVersion: 1,
              appVersion: 'version_0.0.1-c',
              exportedAt: Date.now(),
              projectCount: 1,
              attachmentCount: 0,
              dbSha256,
            }),
            'utf8',
          ),
        },
        { name: 'devmemo.db', data: validDb },
      ]),
    );
    const inspectedLegacy = await svc.inspectBackupArchive(legacyZip);
    expect(inspectedLegacy.manifest.appVersion).toBe('version_0.0.1-c');

    // 3. Future backup (version_2.0.0-a / schemaVersion: 99) is explicitly rejected
    const futureZip = path.join(tmpDir, 'future-v200a.zip');
    fs.writeFileSync(
      futureZip,
      createZipArchive([
        {
          name: 'manifest.json',
          data: Buffer.from(
            JSON.stringify({
              format: BACKUP_FORMAT,
              schemaVersion: 99,
              appVersion: 'version_2.0.0-a',
              exportedAt: Date.now(),
              projectCount: 1,
              attachmentCount: 0,
              dbSha256,
            }),
            'utf8',
          ),
        },
        { name: 'devmemo.db', data: validDb },
      ]),
    );
    await expect(svc.inspectBackupArchive(futureZip)).rejects.toThrow(/version_2\.0\.0-a|旧版不兼容新版/);
  });
});

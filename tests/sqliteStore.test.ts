import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import initSqlJs from 'sql.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AttachmentStore } from '../electron/storage/attachmentStore';
import { ExportService } from '../electron/storage/exportService';
import { SqliteStore } from '../electron/storage/sqliteStore';
import {
  APP_VERSION,
  CURRENT_DB_SCHEMA_VERSION,
  MAX_PROJECT_DESCRIPTION_LENGTH,
} from '../src/domain/models/types';

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

describe('SqliteStore + AttachmentStore + ExportService', () => {
  let tmpDir: string;
  let dbPath: string;
  let store: SqliteStore;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'devmemo-test-'));
    dbPath = path.join(tmpDir, 'data', 'devmemo.db');
    store = await SqliteStore.open(dbPath);
  });

  afterEach(() => {
    try {
      store.close();
    } catch {
      // ignore
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('allows a unified project to store both todos and note paragraphs regardless of legacy mode', async () => {
    const proj = store.createProject({ title: '统一项目', description: 'desc' });
    expect(proj.mode).toBe('todo');
    expect(proj.isPinned).toBe(false);
    expect(proj.pinnedAt).toBeNull();

    const todo = store.createTodo({ projectId: proj.id, content: '待办 A' });
    const para = store.createNoteParagraph({ projectId: proj.id, content: '笔记段落 A' });
    expect(todo.content).toBe('待办 A');
    expect(para.content).toBe('笔记段落 A');

    // Legacy note-mode project also accepts todos
    const legacyNote = store.createProject({ title: '旧笔记项目', mode: 'note' });
    const todoInNote = store.createTodo({ projectId: legacyNote.id, content: '兼容待办' });
    expect(todoInNote.content).toBe('兼容待办');

    // Persistence across reopen
    store.close();
    store = await SqliteStore.open(dbPath);
    expect(store.listTodosByProject(proj.id)).toHaveLength(1);
    expect(store.listNoteParagraphsByProject(proj.id)).toHaveLength(1);
    expect(store.listTodosByProject(legacyNote.id)).toHaveLength(1);
  });

  it('migrates legacy v0.0.1-a database losslessly and drops trg_projects_immutable_mode', async () => {
    const legacyPath = path.join(tmpDir, 'legacy', 'devmemo.db');
    fs.mkdirSync(path.dirname(legacyPath), { recursive: true });

    const wasmPath = path.resolve(process.cwd(), 'node_modules', 'sql.js', 'dist', 'sql-wasm.wasm');
    const wasmBinary = fs.readFileSync(wasmPath);
    const SQL = await initSqlJs({
      wasmBinary: wasmBinary.buffer.slice(
        wasmBinary.byteOffset,
        wasmBinary.byteOffset + wasmBinary.byteLength,
      ),
    });
    const rawDb = new SQL.Database();
    rawDb.run(`
      CREATE TABLE projects (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        mode TEXT NOT NULL DEFAULT 'todo' CHECK (mode IN ('todo', 'note')),
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        deleted_at INTEGER NULL,
        sync_version INTEGER NOT NULL DEFAULT 0,
        sync_status TEXT NOT NULL DEFAULT 'local'
      );
      CREATE TRIGGER trg_projects_immutable_mode
      BEFORE UPDATE OF mode ON projects
      WHEN NEW.mode != OLD.mode
      BEGIN
        SELECT RAISE(ABORT, 'Project mode is immutable');
      END;
      INSERT INTO projects (id, title, description, mode, created_at, updated_at)
      VALUES ('old-1', '旧项目一', '旧简介', 'note', 1000, 1000),
             ('old-2', '旧项目二', '', 'todo', 2000, 2000);
    `);
    fs.writeFileSync(legacyPath, rawDb.export());
    rawDb.close();

    const migrated = await SqliteStore.open(legacyPath);
    try {
      const p1 = migrated.getProject('old-1');
      const p2 = migrated.getProject('old-2');
      expect(p1?.title).toBe('旧项目一');
      expect(p1?.description).toBe('旧简介');
      expect(p1?.isPinned).toBe(false);
      expect(p1?.pinnedAt).toBeNull();
      expect(p2?.manualOrder).toBe(0);
      expect(p1?.manualOrder).toBe(1);

      // Trigger was dropped during migration
      expect(() =>
        migrated.executeRaw('UPDATE projects SET mode = ? WHERE id = ?;', ['todo', 'old-1']),
      ).not.toThrow();

      // Both todo and note work on migrated legacy project
      expect(migrated.createTodo({ projectId: 'old-1', content: '新待办' }).content).toBe('新待办');
      expect(
        migrated.createNoteParagraph({ projectId: 'old-2', content: '新段落' }).content,
      ).toBe('新段落');

      // Default noteHoverHighlight is true even when missing in legacy app_settings
      expect(migrated.getSettings().noteHoverHighlight).toBe(true);
    } finally {
      migrated.close();
    }
  });

  it('validates project description length <= 300 characters on create and update', () => {
    const exact300 = 'a'.repeat(MAX_PROJECT_DESCRIPTION_LENGTH);
    const over300 = 'a'.repeat(MAX_PROJECT_DESCRIPTION_LENGTH + 1);

    expect(() => store.createProject({ title: '超长', description: over300 })).toThrow('300');

    const proj = store.createProject({ title: '合法', description: exact300 });
    expect(proj.description.length).toBe(300);

    expect(() => store.updateProject({ id: proj.id, description: over300 })).toThrow('300');
    const updated = store.updateProject({ id: proj.id, description: '简短简介' });
    expect(updated.description).toBe('简短简介');
  });

  it('supports pinning toggle and manual project reordering without polluting updatedAt', async () => {
    const p1 = store.createProject({ title: 'P1' });
    await new Promise((r) => setTimeout(r, 10));
    const p2 = store.createProject({ title: 'P2' });
    await new Promise((r) => setTimeout(r, 10));
    const p3 = store.createProject({ title: 'P3' });

    const originalP1UpdatedAt = p1.updatedAt;
    const pinned = store.updateProject({ id: p1.id, isPinned: true });
    expect(pinned.isPinned).toBe(true);
    expect(pinned.pinnedAt).not.toBeNull();
    expect(pinned.updatedAt).toBe(originalP1UpdatedAt);

    const unpinned = store.updateProject({ id: p1.id, isPinned: false });
    expect(unpinned.isPinned).toBe(false);
    expect(unpinned.pinnedAt).toBeNull();
    expect(unpinned.updatedAt).toBe(originalP1UpdatedAt);

    const beforeReorderUpdated = new Map(store.listProjects().map((p) => [p.id, p.updatedAt]));
    const reordered = store.reorderProjects([p1.id, p3.id, p2.id]);
    const byId = new Map(reordered.map((p) => [p.id, p]));
    expect(byId.get(p1.id)?.manualOrder).toBe(0);
    expect(byId.get(p3.id)?.manualOrder).toBe(1);
    expect(byId.get(p2.id)?.manualOrder).toBe(2);
    // updated_at must NOT be modified by reorderProjects
    expect(byId.get(p1.id)?.updatedAt).toBe(beforeReorderUpdated.get(p1.id));
    expect(byId.get(p2.id)?.updatedAt).toBe(beforeReorderUpdated.get(p2.id));
    expect(byId.get(p3.id)?.updatedAt).toBe(beforeReorderUpdated.get(p3.id));
  });

  it('enforces MAX_TODO_DEPTH = 3 at both service and SQLite CHECK/trigger levels', () => {
    const proj = store.createProject({ title: '树形测试' });
    const l1 = store.createTodo({ projectId: proj.id, content: 'L1' });
    const l2 = store.createTodo({ projectId: proj.id, parentId: l1.id, content: 'L2' });
    const l3 = store.createTodo({ projectId: proj.id, parentId: l2.id, content: 'L3' });

    expect(l1.depth).toBe(1);
    expect(l2.depth).toBe(2);
    expect(l3.depth).toBe(3);

    // Service rejects L4
    expect(() => store.createTodo({ projectId: proj.id, parentId: l3.id, content: 'L4' })).toThrow();

    // DB CHECK/trigger rejects raw L4 insert
    expect(() =>
      store.executeRaw(
        `INSERT INTO todo_items (id, project_id, parent_id, depth, content, is_completed, created_at, updated_at)
         VALUES (?, ?, ?, 4, 'RAW_L4', 0, 1, 1);`,
        ['raw-l4', proj.id, l3.id],
      ),
    ).toThrow();
  });

  it('cascades soft deletion across descendants and attachments', () => {
    const proj = store.createProject({ title: '删除测试' });
    const l1 = store.createTodo({ projectId: proj.id, content: 'L1' });
    const l2 = store.createTodo({ projectId: proj.id, parentId: l1.id, content: 'L2' });
    const att = store.createAttachment({
      projectId: proj.id,
      todoId: l2.id,
      fileName: 'a.png',
      relativePath: `attachments/${proj.id}/a.png`,
      mimeType: 'image/png',
      fileSize: 68,
    });

    const delRes = store.deleteTodo(l1.id);
    expect(delRes.deletedTodoIds.sort()).toEqual([l1.id, l2.id].sort());
    expect(delRes.deletedAttachmentIds).toEqual([att.id]);
    expect(store.listTodosByProject(proj.id)).toHaveLength(0);
    expect(store.listAttachmentsByProject(proj.id)).toHaveLength(0);

    // Tombstone preserved in DB
    const rawTodo = store.getRawRow('todo_items', l2.id);
    expect(rawTodo?.deleted_at).not.toBeNull();
  });

  it('creates note paragraphs, splits while preserving first created_at, and stamps new paragraph', async () => {
    const noteProj = store.createProject({ title: '笔记项目' });
    expect(store.listNoteParagraphsByProject(noteProj.id)).toHaveLength(0);
    const first = store.createNoteParagraph({ projectId: noteProj.id, content: '' });
    const originalCreatedAt = first.createdAt;

    await new Promise((r) => setTimeout(r, 15));
    const split = store.splitNoteParagraph({
      paragraphId: first.id,
      beforeContent: '第一段',
      afterContent: '第二段',
    });

    expect(split.updatedParagraph.content).toBe('第一段');
    expect(split.updatedParagraph.createdAt).toBe(originalCreatedAt);
    expect(split.newParagraph.content).toBe('第二段');
    expect(split.newParagraph.createdAt).toBeGreaterThanOrEqual(originalCreatedAt);
    expect(store.listNoteParagraphsByProject(noteProj.id).map((p) => p.content)).toEqual([
      '第一段',
      '第二段',
    ]);
  });

  it('saves attachments safely under data/attachments and exports unified MD/JSON/HTML', () => {
    const dataDir = path.join(tmpDir, 'data');
    const attStore = new AttachmentStore(dataDir);
    const exportSvc = new ExportService(store, attStore);

    const proj = store.createProject({ title: '图文统一导出' });
    const todo = store.createTodo({ projectId: proj.id, content: '含图待办' });
    store.createNoteParagraph({ projectId: proj.id, content: '统一导出的笔记段落' });
    const saved = attStore.saveFromBuffer(proj.id, 'tiny.png', 'image/png', TINY_PNG);

    expect(saved.relativePath).toMatch(new RegExp(`^attachments/${proj.id}/.+\\.png$`));
    expect(() => attStore.resolveSafeAttachmentPath('../devmemo.db')).toThrow();

    store.createAttachment({
      id: saved.id,
      projectId: proj.id,
      todoId: todo.id,
      fileName: saved.fileName,
      relativePath: saved.relativePath,
      mimeType: saved.mimeType,
      fileSize: saved.fileSize,
    });

    const outMd = path.join(tmpDir, 'exports', 'unified.md');
    const mdResult = exportSvc.exportProjectToPath(proj.id, 'md', outMd);
    expect(mdResult.copiedAssetCount).toBe(1);
    const mdText = fs.readFileSync(outMd, 'utf8');
    expect(mdText).toContain(`./unified_assets/${saved.id}.png`);
    expect(mdText).toContain('统一导出的笔记段落');

    const outHtml = path.join(tmpDir, 'exports', 'unified.html');
    exportSvc.exportProjectToPath(proj.id, 'html', outHtml);
    const htmlText = fs.readFileSync(outHtml, 'utf8');
    expect(htmlText).toContain('data:image/png;base64,');
    expect(htmlText).toContain('统一导出的笔记段落');
  });

  it('clamps settings left pane ratio and persists noteHoverHighlight and manual sort', () => {
    expect(store.getSettings().noteHoverHighlight).toBe(true);

    const updated = store.updateSettings({
      layoutLeftPaneRatio: 0.99,
      todoIncompleteSort: 'desc',
      todoCompletedSort: 'asc',
      todoAutoCompleteParent: true,
      projectSortBy: 'manual',
      uiTheme: 'dark',
      noteHoverHighlight: false,
    });
    expect(updated.layoutLeftPaneRatio).toBe(0.333);
    expect(updated.todoIncompleteSort).toBe('desc');
    expect(updated.todoCompletedSort).toBe('asc');
    expect(updated.todoAutoCompleteParent).toBe(true);
    expect(updated.projectSortBy).toBe('manual');
    expect(updated.uiTheme).toBe('dark');
    expect(updated.noteHoverHighlight).toBe(false);

    const reEnabled = store.updateSettings({ noteHoverHighlight: true });
    expect(reEnabled.noteHoverHighlight).toBe(true);
  });

  it('persists uiFontSize and projectOpenTabMode settings with v0.0.1-c defaults', () => {
    const defaults = store.getSettings();
    expect(defaults.uiFontSize).toBe('medium');
    expect(defaults.projectOpenTabMode).toBe('always_todo');

    const updated = store.updateSettings({
      uiFontSize: 'large',
      projectOpenTabMode: 'last_visited',
    });
    expect(updated.uiFontSize).toBe('large');
    expect(updated.projectOpenTabMode).toBe('last_visited');

    const small = store.updateSettings({ uiFontSize: 'small' });
    expect(small.uiFontSize).toBe('small');
  });

  it('migrates v0.0.1-b tables losslessly to v0.0.1-c columns', async () => {
    const legacyPath = path.join(tmpDir, 'legacy-b', 'devmemo.db');
    fs.mkdirSync(path.dirname(legacyPath), { recursive: true });

    const wasmPath = path.resolve(process.cwd(), 'node_modules', 'sql.js', 'dist', 'sql-wasm.wasm');
    const wasmBinary = fs.readFileSync(wasmPath);
    const SQL = await initSqlJs({
      wasmBinary: wasmBinary.buffer.slice(
        wasmBinary.byteOffset,
        wasmBinary.byteOffset + wasmBinary.byteLength,
      ),
    });
    const rawDb = new SQL.Database();
    rawDb.run(`
      CREATE TABLE projects (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        mode TEXT NOT NULL DEFAULT 'todo',
        is_pinned INTEGER NOT NULL DEFAULT 0,
        pinned_at INTEGER NULL,
        manual_order INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        deleted_at INTEGER NULL,
        sync_version INTEGER NOT NULL DEFAULT 0,
        sync_status TEXT NOT NULL DEFAULT 'local'
      );
      CREATE TABLE note_paragraphs (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        order_index INTEGER NOT NULL,
        content TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        deleted_at INTEGER NULL,
        sync_version INTEGER NOT NULL DEFAULT 0,
        sync_status TEXT NOT NULL DEFAULT 'local'
      );
      INSERT INTO projects (id, title, created_at, updated_at) VALUES ('p-b', 'B版项目', 1000, 2000);
      INSERT INTO note_paragraphs (id, project_id, order_index, content, created_at, updated_at)
      VALUES ('n-b', 'p-b', 0, '旧段落', 1500, 1500);
    `);
    fs.writeFileSync(legacyPath, rawDb.export());
    rawDb.close();

    const migrated = await SqliteStore.open(legacyPath);
    try {
      const proj = migrated.getProject('p-b');
      expect(proj?.lastTab).toBe('todo');
      const notes = migrated.listNoteParagraphsByProject('p-b');
      expect(notes).toHaveLength(1);
      expect(notes[0].isArchived).toBe(false);
      expect(notes[0].archivedAt).toBeNull();
    } finally {
      migrated.close();
    }
  });

  it('updates project lastTab without changing updated_at', async () => {
    const proj = store.createProject({ title: '视图记忆项目' });
    const originalUpdatedAt = proj.updatedAt;
    expect(proj.lastTab).toBe('todo');

    await new Promise((r) => setTimeout(r, 15));
    store.updateProjectLastTab(proj.id, 'note');
    const after = store.getProject(proj.id);
    expect(after?.lastTab).toBe('note');
    expect(after?.updatedAt).toBe(originalUpdatedAt);
  });

  it('archives and unarchives note paragraphs while strictly preserving created_at', async () => {
    const proj = store.createProject({ title: '归档测试项目' });
    const para = store.createNoteParagraph({ projectId: proj.id, content: '需要归档的记录' });
    const originalCreatedAt = para.createdAt;

    await new Promise((r) => setTimeout(r, 15));
    const archived = store.setNoteParagraphArchived(para.id, true);
    expect(archived.isArchived).toBe(true);
    expect(archived.archivedAt).not.toBeNull();
    expect(archived.createdAt).toBe(originalCreatedAt);

    // Project note count still includes archived paragraphs
    expect(store.listProjects().find((p) => p.id === proj.id)?.noteParagraphCount).toBe(1);

    const unarchived = store.setNoteParagraphArchived(para.id, false);
    expect(unarchived.isArchived).toBe(false);
    expect(unarchived.archivedAt).toBeNull();
    expect(unarchived.createdAt).toBe(originalCreatedAt);
  });

  it('physically deletes blank note paragraphs and soft-deletes non-blank ones into recycle bin', () => {
    const proj = store.createProject({ title: '空白段落删除' });
    const blank = store.createNoteParagraph({ projectId: proj.id, content: '   ' });
    const contentPara = store.createNoteParagraph({ projectId: proj.id, content: '有内容' });

    store.deleteNoteParagraph(blank.id);
    store.deleteNoteParagraph(contentPara.id);

    expect(store.getRawRow('note_paragraphs', blank.id)).toBeNull();
    expect(store.getRawRow('note_paragraphs', contentPara.id)?.deleted_at).not.toBeNull();

    const bin = store.listRecycleBin();
    expect(bin.notes.map((n) => n.paragraph.id)).toEqual([contentPara.id]);

    const restored = store.restoreNoteParagraph(contentPara.id);
    expect(restored.deletedAt).toBeNull();
    expect(store.listNoteParagraphsByProject(proj.id).map((p) => p.id)).toEqual([contentPara.id]);
  });

  it('restores deleted projects only with children from the same deletion batch timestamp', async () => {
    const proj = store.createProject({ title: '批次隔离项目' });
    const preDeletedTodo = store.createTodo({ projectId: proj.id, content: '提前删除的待办' });
    const preDeletedNote = store.createNoteParagraph({
      projectId: proj.id,
      content: '提前删除的笔记',
    });
    const liveTodo = store.createTodo({ projectId: proj.id, content: '随项目删的待办' });
    const liveNote = store.createNoteParagraph({
      projectId: proj.id,
      content: '随项目删的笔记',
    });

    store.deleteTodo(preDeletedTodo.id);
    store.deleteNoteParagraph(preDeletedNote.id);

    await new Promise((r) => setTimeout(r, 15));
    store.deleteProject(proj.id);

    // While project is deleted, its deleted children must NOT appear under standalone todo/note lists
    const binDuring = store.listRecycleBin();
    expect(binDuring.projects.map((p) => p.project.id)).toEqual([proj.id]);
    expect(binDuring.projects[0].todoCount).toBe(1);
    expect(binDuring.projects[0].noteParagraphCount).toBe(1);
    expect(binDuring.todos).toHaveLength(0);
    expect(binDuring.notes).toHaveLength(0);

    store.restoreProject(proj.id);

    // Only same-batch children are restored; previously deleted items remain in recycle bin
    expect(store.listTodosByProject(proj.id).map((t) => t.id)).toEqual([liveTodo.id]);
    expect(store.listNoteParagraphsByProject(proj.id).map((n) => n.id)).toEqual([liveNote.id]);

    const binAfter = store.listRecycleBin();
    expect(binAfter.projects).toHaveLength(0);
    expect(binAfter.todos.map((t) => t.todo.id)).toEqual([preDeletedTodo.id]);
    expect(binAfter.notes.map((n) => n.paragraph.id)).toEqual([preDeletedNote.id]);
  });

  it('restores deleted todo with soft-deleted ancestor chain and promotes orphan when ancestor is purged', async () => {
    const proj = store.createProject({ title: '待办恢复树' });
    const l1 = store.createTodo({ projectId: proj.id, content: 'L1' });
    const l2 = store.createTodo({ projectId: proj.id, parentId: l1.id, content: 'L2' });
    const l3 = store.createTodo({ projectId: proj.id, parentId: l2.id, content: 'L3' });
    const att = store.createAttachment({
      projectId: proj.id,
      todoId: l3.id,
      fileName: 'c.png',
      relativePath: `attachments/${proj.id}/c.png`,
      mimeType: 'image/png',
      fileSize: 10,
    });

    // Case 1: Delete subtree together, restore leaf L3 -> ancestors L1/L2 restored too
    store.deleteTodo(l1.id);
    const restoredL3 = store.restoreTodo(l3.id);
    expect(restoredL3.parentId).toBe(l2.id);
    expect(restoredL3.depth).toBe(3);
    expect(store.listTodosByProject(proj.id).map((t) => t.id).sort()).toEqual(
      [l1.id, l2.id, l3.id].sort(),
    );
    expect(store.listAttachmentsByProject(proj.id).map((a) => a.id)).toEqual([att.id]);

    // Case 2: Delete L2 first, then simulate physically purged parent L1 via raw SQL
    await new Promise((r) => setTimeout(r, 15));
    store.deleteTodo(l2.id);
    store.executeRaw('PRAGMA foreign_keys = OFF;');
    store.executeRaw('DELETE FROM todo_items WHERE id = ?;', [l1.id]);
    store.executeRaw('PRAGMA foreign_keys = ON;');

    const promotedL2 = store.restoreTodo(l2.id);
    expect(promotedL2.parentId).toBeNull();
    expect(promotedL2.depth).toBe(1);

    const shiftedL3 = store.listTodosByProject(proj.id).find((t) => t.id === l3.id);
    expect(shiftedL3?.parentId).toBe(l2.id);
    expect(shiftedL3?.depth).toBe(2);
  });

  it('purges projects, todos, notes and empties recycle bin returning physical attachment paths', () => {
    const p1 = store.createProject({ title: '彻底删除项目' });
    const t1 = store.createTodo({ projectId: p1.id, content: 'p1 todo' });
    store.createAttachment({
      projectId: p1.id,
      todoId: t1.id,
      fileName: 'p1.png',
      relativePath: `attachments/${p1.id}/p1.png`,
      mimeType: 'image/png',
      fileSize: 10,
    });
    store.deleteProject(p1.id);
    expect(store.purgeProject(p1.id)).toEqual([`attachments/${p1.id}/p1.png`]);
    expect(store.getRawRow('projects', p1.id)).toBeNull();

    const p2 = store.createProject({ title: '存活项目' });
    const t2 = store.createTodo({ projectId: p2.id, content: '根待办' });
    const t2Child = store.createTodo({ projectId: p2.id, parentId: t2.id, content: '子待办' });
    store.createAttachment({
      projectId: p2.id,
      todoId: t2Child.id,
      fileName: 't2.png',
      relativePath: `attachments/${p2.id}/t2.png`,
      mimeType: 'image/png',
      fileSize: 10,
    });
    const t3 = store.createTodo({ projectId: p2.id, content: '清空目标' });
    store.createAttachment({
      projectId: p2.id,
      todoId: t3.id,
      fileName: 't3.png',
      relativePath: `attachments/${p2.id}/t3.png`,
      mimeType: 'image/png',
      fileSize: 10,
    });
    const n1 = store.createNoteParagraph({ projectId: p2.id, content: '待彻底删除笔记' });

    store.deleteTodo(t2.id);
    expect(store.purgeTodo(t2.id)).toEqual([`attachments/${p2.id}/t2.png`]);
    expect(store.getRawRow('todo_items', t2Child.id)).toBeNull();

    store.deleteNoteParagraph(n1.id);
    store.purgeNoteParagraph(n1.id);
    expect(store.getRawRow('note_paragraphs', n1.id)).toBeNull();

    store.deleteTodo(t3.id);
    const emptiedPaths = store.emptyRecycleBin();
    expect(emptiedPaths).toEqual([`attachments/${p2.id}/t3.png`]);
    const bin = store.listRecycleBin();
    expect(bin.projects).toHaveLength(0);
    expect(bin.todos).toHaveLength(0);
    expect(bin.notes).toHaveLength(0);
  });

  it('exports database bytes and opens them back via openFromBuffer', async () => {
    const proj = store.createProject({ title: '快照测试项目' });
    const bytes = store.exportDatabaseBytes();
    const probe = await SqliteStore.openFromBuffer(bytes);
    try {
      probe.verifyRequiredTables();
      expect(probe.getProject(proj.id)?.title).toBe('快照测试项目');
    } finally {
      probe.close();
    }
  });

  it('persists schema_version = 2 and APP_VERSION metadata and migrates v0.0.1-c losslessly', async () => {
    const meta = store.readSchemaMetadata();
    expect(meta.schemaVersion).toBe(CURRENT_DB_SCHEMA_VERSION);
    expect(meta.appVersion).toBe(APP_VERSION);

    // Simulate a v0.0.1-c database (user_version = 0, no meta.* keys in app_settings)
    const legacyPath = path.join(tmpDir, 'v001c', 'devmemo.db');
    fs.mkdirSync(path.dirname(legacyPath), { recursive: true });
    const wasmPath = path.resolve(process.cwd(), 'node_modules', 'sql.js', 'dist', 'sql-wasm.wasm');
    const wasmBinary = fs.readFileSync(wasmPath);
    const SQL = await initSqlJs({
      wasmBinary: wasmBinary.buffer.slice(
        wasmBinary.byteOffset,
        wasmBinary.byteOffset + wasmBinary.byteLength,
      ),
    });
    const rawDb = new SQL.Database();
    rawDb.run(`
      CREATE TABLE projects (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        mode TEXT NOT NULL DEFAULT 'todo',
        last_tab TEXT NOT NULL DEFAULT 'todo',
        is_pinned INTEGER NOT NULL DEFAULT 0,
        pinned_at INTEGER NULL,
        manual_order INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        deleted_at INTEGER NULL,
        sync_version INTEGER NOT NULL DEFAULT 0,
        sync_status TEXT NOT NULL DEFAULT 'local'
      );
      INSERT INTO projects (id, title, created_at, updated_at) VALUES ('p-legacy', 'v0.0.1-c 项目', 1000, 1000);
    `);
    fs.writeFileSync(legacyPath, rawDb.export());
    rawDb.close();

    const upgraded = await SqliteStore.open(legacyPath);
    try {
      expect(upgraded.getProject('p-legacy')?.title).toBe('v0.0.1-c 项目');
      expect(upgraded.readSchemaMetadata()).toEqual({
        schemaVersion: CURRENT_DB_SCHEMA_VERSION,
        appVersion: APP_VERSION,
      });
    } finally {
      upgraded.close();
    }
  });

  it('rejects opening a database created by a newer schema or app version', async () => {
    const futureSchemaPath = path.join(tmpDir, 'future-schema', 'devmemo.db');
    fs.mkdirSync(path.dirname(futureSchemaPath), { recursive: true });
    const wasmPath = path.resolve(process.cwd(), 'node_modules', 'sql.js', 'dist', 'sql-wasm.wasm');
    const wasmBinary = fs.readFileSync(wasmPath);
    const SQL = await initSqlJs({
      wasmBinary: wasmBinary.buffer.slice(
        wasmBinary.byteOffset,
        wasmBinary.byteOffset + wasmBinary.byteLength,
      ),
    });

    const dbFutureSchema = new SQL.Database();
    dbFutureSchema.run('PRAGMA user_version = 99;');
    fs.writeFileSync(futureSchemaPath, dbFutureSchema.export());
    dbFutureSchema.close();

    await expect(SqliteStore.open(futureSchemaPath)).rejects.toThrow(/更高版本|旧版不兼容新版/);

    const futureAppPath = path.join(tmpDir, 'future-app', 'devmemo.db');
    fs.mkdirSync(path.dirname(futureAppPath), { recursive: true });
    const dbFutureApp = new SQL.Database();
    dbFutureApp.run(`
      PRAGMA user_version = ${CURRENT_DB_SCHEMA_VERSION};
      CREATE TABLE app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL);
      INSERT INTO app_settings (key, value, updated_at) VALUES ('meta.schema_version', '${CURRENT_DB_SCHEMA_VERSION}', 1000);
      INSERT INTO app_settings (key, value, updated_at) VALUES ('meta.app_version', 'version_2.0.0-a', 1000);
    `);
    fs.writeFileSync(futureAppPath, dbFutureApp.export());
    dbFutureApp.close();

    await expect(SqliteStore.open(futureAppPath)).rejects.toThrow(/version_2\.0\.0-a/);
  });
});

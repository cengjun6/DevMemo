import { describe, expect, it } from 'vitest';
import type { NoteParagraph, Project, TodoAttachment, TodoItem } from '../src/domain/models/types';
import {
  EXPORT_SCHEMA_VERSION,
  buildExportHtml,
  buildExportJson,
  buildExportMarkdown,
  sanitizeFileName,
} from '../src/domain/services/exportFormatter';

const unifiedProject: Project = {
  id: 'proj-unified',
  title: 'DevMemo: 测试/项目',
  description: '统一项目导出测试',
  mode: 'todo',
  lastTab: 'todo',
  isPinned: true,
  pinnedAt: 1700000050000,
  manualOrder: 0,
  createdAt: 1700000000000,
  updatedAt: 1700000100000,
  deletedAt: null,
  syncVersion: 1,
  syncStatus: 'local',
};

const sampleTodos: TodoItem[] = [
  {
    id: 't1',
    projectId: 'proj-unified',
    parentId: null,
    depth: 1,
    content: '一级任务',
    isCompleted: false,
    completedAt: null,
    createdAt: 1700000001000,
    updatedAt: 1700000001000,
    deletedAt: null,
    syncVersion: 0,
    syncStatus: 'local',
  },
  {
    id: 't2',
    projectId: 'proj-unified',
    parentId: 't1',
    depth: 2,
    content: '二级子任务',
    isCompleted: true,
    completedAt: 1700000005000,
    createdAt: 1700000002000,
    updatedAt: 1700000005000,
    deletedAt: null,
    syncVersion: 1,
    syncStatus: 'dirty',
  },
  {
    id: 't3',
    projectId: 'proj-unified',
    parentId: null,
    depth: 1,
    content: '已完成一级',
    isCompleted: true,
    completedAt: 1700000006000,
    createdAt: 1700000003000,
    updatedAt: 1700000006000,
    deletedAt: null,
    syncVersion: 1,
    syncStatus: 'dirty',
  },
];

const sampleAtts: TodoAttachment[] = [
  {
    id: 'att1',
    projectId: 'proj-unified',
    todoId: 't2',
    fileName: 'diagram.png',
    relativePath: 'attachments/proj-unified/att1.png',
    mimeType: 'image/png',
    fileSize: 64,
    createdAt: 1700000004000,
    deletedAt: null,
    syncVersion: 0,
    syncStatus: 'local',
  },
];

const sampleParagraphs: NoteParagraph[] = [
  {
    id: 'n1',
    projectId: 'proj-unified',
    orderIndex: 0,
    content: '# 第一段标题\n这里有 **加粗** 和 `code`',
    isArchived: false,
    archivedAt: null,
    createdAt: 1700000010000,
    updatedAt: 1700000010000,
    deletedAt: null,
    syncVersion: 0,
    syncStatus: 'local',
  },
  {
    id: 'n2',
    projectId: 'proj-unified',
    orderIndex: 1,
    content: '第二段内容 <script>alert(1)</script>',
    isArchived: false,
    archivedAt: null,
    createdAt: 1700000020000,
    updatedAt: 1700000020000,
    deletedAt: null,
    syncVersion: 0,
    syncStatus: 'local',
  },
];

describe('exportFormatter', () => {
  it('sanitizes filenames safely for Windows', () => {
    expect(sanitizeFileName('DevMemo: 测试/项目*?')).toBe('DevMemo_ 测试_项目__');
  });

  it('exports unified project to Markdown with both todos and notes', () => {
    const md = buildExportMarkdown({
      project: unifiedProject,
      todos: sampleTodos,
      attachments: sampleAtts,
      paragraphs: sampleParagraphs,
      settings: { todoIncompleteSort: 'asc', todoCompletedSort: 'desc' },
      exportedAt: 1700000200000,
      assetsDirName: 'demo_assets',
      assetLookup: {
        att1: {
          attachmentId: 'att1',
          fileName: 'diagram.png',
          relativePath: 'attachments/proj-unified/att1.png',
          mimeType: 'image/png',
          exportFileName: 'att1.png',
        },
      },
    });

    expect(md).not.toContain('**模式**');
    expect(md).toContain('## 待办事项');
    expect(md).toContain('### 未完成 (1)');
    expect(md).toContain('### 已完成 (1)');
    expect(md).toContain('- [ ] 一级任务');
    expect(md).toContain('  - [x] 二级子任务');
    expect(md).toContain('![diagram.png](./demo_assets/att1.png)');
    expect(md).toContain('## 笔记记录');
    expect(md).toContain('# 第一段标题');
    expect(md).toContain('第二段内容');
  });

  it('exports unified project to structured JSON v2.0.0 with todos, attachments, notes, and pin metadata', () => {
    const jsonText = buildExportJson({
      project: unifiedProject,
      todos: sampleTodos,
      attachments: sampleAtts,
      paragraphs: sampleParagraphs,
      settings: { todoIncompleteSort: 'asc', todoCompletedSort: 'desc' },
      exportedAt: 1700000200000,
    });
    const parsed = JSON.parse(jsonText);
    expect(EXPORT_SCHEMA_VERSION).toBe('2.0.0');
    expect(parsed.schemaVersion).toBe('2.0.0');
    expect(parsed.project.isPinned).toBe(true);
    expect(parsed.project.manualOrder).toBe(0);
    expect(parsed.todos.incomplete).toHaveLength(1);
    expect(parsed.todos.completed).toHaveLength(1);
    expect(parsed.todos.attachments).toHaveLength(1);
    expect(parsed.notes.paragraphs).toHaveLength(2);
  });

  it('exports unified HTML with inline images, compact fine-line note sheet (no zebra stripes), and XSS sanitization', () => {
    const dataUrl = 'data:image/png;base64,iVBORw0KGgo=';
    const html = buildExportHtml({
      project: unifiedProject,
      todos: sampleTodos,
      attachments: sampleAtts,
      paragraphs: sampleParagraphs,
      settings: { todoIncompleteSort: 'asc', todoCompletedSort: 'desc' },
      exportedAt: 1700000200000,
      assetLookup: {
        att1: {
          attachmentId: 'att1',
          fileName: 'diagram.png',
          relativePath: 'attachments/proj-unified/att1.png',
          mimeType: 'image/png',
          exportFileName: 'att1.png',
          dataUrl,
        },
      },
    });

    expect(html).toContain('待办事项');
    expect(html).toContain('笔记记录');
    expect(html).toContain(dataUrl);
    expect(html).toContain('已完成 · 1');
    expect(html).toContain('note-editor-sheet');
    expect(html).toContain('border-top: 1px solid var(--note-divider)');
    expect(html).not.toContain('para-odd');
    expect(html).not.toContain('para-even');
    expect(html).not.toContain('#eaf4ff');
    expect(html).toContain('<strong>加粗</strong>');
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('note-time');
  });
});

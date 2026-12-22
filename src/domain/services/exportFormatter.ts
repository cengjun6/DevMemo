import {
  formatTimestamp,
  type AppSettings,
  type ExportAttachmentAsset,
  type NoteParagraph,
  type Project,
  type TodoAttachment,
  type TodoItem,
  type TodoTreeNode,
} from '../models/types';
import { escapeHtmlBasic, renderMarkdownSafe } from './markdownRenderer';
import { buildTodoTree } from './todoTreeEngine';

export const EXPORT_SCHEMA_VERSION = '2.0.0';

export interface ProjectExportPayload {
  project: Project;
  todos: TodoItem[];
  attachments: TodoAttachment[];
  paragraphs: NoteParagraph[];
  settings: Pick<AppSettings, 'todoIncompleteSort' | 'todoCompletedSort'>;
  exportedAt: number;
  /** Folder name next to exported .md file, e.g., "MyProject_assets" */
  assetsDirName?: string;
  /** Map keyed by attachment.id */
  assetLookup?: Record<string, ExportAttachmentAsset>;
}

export function sanitizeFileName(name: string): string {
  const cleaned = name
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/[. ]+$/, '');
  return (cleaned || 'DevMemo_Export').slice(0, 80);
}

function sortParagraphs(paragraphs: NoteParagraph[]): NoteParagraph[] {
  return paragraphs
    .filter((p) => p.deletedAt === null)
    .sort((a, b) => a.orderIndex - b.orderIndex || a.createdAt - b.createdAt || a.id.localeCompare(b.id));
}

function renderTodoMarkdownNode(
  node: TodoTreeNode,
  assetsDirName: string | undefined,
  assetLookup: Record<string, ExportAttachmentAsset>,
  lines: string[],
): void {
  const indent = '  '.repeat(Math.max(0, node.depth - 1));
  const check = node.isCompleted ? 'x' : ' ';
  const ts = formatTimestamp(node.createdAt);
  const completedTag = node.completedAt ? ` · 完成于 ${formatTimestamp(node.completedAt)}` : '';
  lines.push(`${indent}- [${check}] ${node.content}  \`[${ts}${completedTag}]\``);

  for (const att of node.attachments) {
    const asset = assetLookup[att.id];
    const targetPath =
      asset && assetsDirName
        ? `./${assetsDirName}/${asset.exportFileName}`
        : `./${att.relativePath}`;
    const safeAlt = att.fileName.replace(/[\[\]]/g, '');
    lines.push(`${indent}  ![${safeAlt}](${targetPath})`);
  }

  for (const child of node.children) {
    renderTodoMarkdownNode(child, assetsDirName, assetLookup, lines);
  }
}

export function buildExportMarkdown(payload: ProjectExportPayload): string {
  const { project, todos, attachments, paragraphs, settings, exportedAt, assetsDirName } = payload;
  const assetLookup = payload.assetLookup ?? {};
  const lines: string[] = [];

  lines.push(`# ${project.title}`);
  lines.push('');
  if (project.description.trim()) {
    lines.push(`> ${project.description.trim()}`);
    lines.push('');
  }
  lines.push(`- **创建时间**：${formatTimestamp(project.createdAt)}`);
  lines.push(`- **更新时间**：${formatTimestamp(project.updatedAt)}`);
  lines.push(`- **导出时间**：${formatTimestamp(exportedAt)}`);
  lines.push('');
  lines.push('---');
  lines.push('');

  const tree = buildTodoTree(todos, attachments, {
    incompleteSort: settings.todoIncompleteSort,
    completedSort: settings.todoCompletedSort,
  });

  lines.push('## 待办事项');
  lines.push('');
  if (tree.totalCount === 0) {
    lines.push('_暂无待办事项。_');
    lines.push('');
  } else {
    lines.push(`### 未完成 (${tree.incomplete.length})`);
    lines.push('');
    if (tree.incomplete.length === 0) {
      lines.push('_暂无未完成的一级待办。_');
    } else {
      for (const root of tree.incomplete) {
        renderTodoMarkdownNode(root, assetsDirName, assetLookup, lines);
      }
    }
    lines.push('');

    if (tree.showCompletedDivider) {
      lines.push(`### 已完成 (${tree.completed.length})`);
      lines.push('');
      for (const root of tree.completed) {
        renderTodoMarkdownNode(root, assetsDirName, assetLookup, lines);
      }
      lines.push('');
    }
  }

  const sorted = sortParagraphs(paragraphs);
  lines.push('## 笔记记录');
  lines.push('');
  const hasEffectiveParagraphs = sorted.some((p) => p.content.trim().length > 0);
  if (sorted.length === 0 || !hasEffectiveParagraphs) {
    lines.push('_暂无笔记内容。_');
    lines.push('');
  } else {
    sorted.forEach((p, idx) => {
      lines.push(`<!-- 段落 ${idx + 1} | ${formatTimestamp(p.createdAt)} -->`);
      lines.push(p.content);
      lines.push('');
      lines.push(`> _记录于 ${formatTimestamp(p.createdAt)}_`);
      lines.push('');
      if (idx < sorted.length - 1) {
        lines.push('---');
        lines.push('');
      }
    });
  }

  return lines.join('\n').trimEnd() + '\n';
}

export function buildExportJson(payload: ProjectExportPayload): string {
  const { project, todos, attachments, paragraphs, settings, exportedAt } = payload;

  const tree = buildTodoTree(todos, attachments, {
    incompleteSort: settings.todoIncompleteSort,
    completedSort: settings.todoCompletedSort,
  });
  const activeAttachments = attachments.filter((a) => a.deletedAt === null);
  const sorted = sortParagraphs(paragraphs);

  return JSON.stringify(
    {
      schemaVersion: EXPORT_SCHEMA_VERSION,
      exportedAt,
      exportedAtIso: new Date(exportedAt).toISOString(),
      project: {
        id: project.id,
        title: project.title,
        description: project.description,
        mode: project.mode,
        isPinned: project.isPinned,
        manualOrder: project.manualOrder,
        createdAt: project.createdAt,
        updatedAt: project.updatedAt,
        syncVersion: project.syncVersion,
      },
      sortSettings: {
        incompleteSort: settings.todoIncompleteSort,
        completedSort: settings.todoCompletedSort,
      },
      stats: {
        todoTotalCount: tree.totalCount,
        todoIncompleteCount: tree.incompleteCount,
        todoCompletedCount: tree.completedCount,
        completedRootCount: tree.completedRootCount,
        paragraphCount: sorted.length,
        characterCount: sorted.reduce((acc, p) => acc + p.content.length, 0),
      },
      todos: {
        incomplete: tree.incomplete,
        completed: tree.completed,
        attachments: activeAttachments,
      },
      notes: {
        paragraphs: sorted,
      },
    },
    null,
    2,
  );
}

function renderTodoHtmlNode(
  node: TodoTreeNode,
  assetLookup: Record<string, ExportAttachmentAsset>,
): string {
  const completedClass = node.isCompleted ? ' is-completed' : '';
  const checkMark = node.isCompleted ? '✓' : '';
  const meta = node.completedAt
    ? `${formatTimestamp(node.createdAt)} · 完成于 ${formatTimestamp(node.completedAt)}`
    : formatTimestamp(node.createdAt);

  const imagesHtml =
    node.attachments.length > 0
      ? `<div class="todo-attachments">${node.attachments
          .map((att) => {
            const asset = assetLookup[att.id];
            const src = asset?.dataUrl ? escapeHtmlBasic(asset.dataUrl) : '';
            const alt = escapeHtmlBasic(att.fileName);
            if (src) {
              return `<figure class="att-card"><img src="${src}" alt="${alt}" /><figcaption>${alt}</figcaption></figure>`;
            }
            return `<span class="att-missing">[图片: ${alt}]</span>`;
          })
          .join('')}</div>`
      : '';

  const childrenHtml =
    node.children.length > 0
      ? `<div class="todo-children">${node.children
          .map((child) => renderTodoHtmlNode(child, assetLookup))
          .join('')}</div>`
      : '';

  return `
    <div class="todo-node depth-${node.depth}${completedClass}">
      <div class="todo-row">
        <span class="todo-check" aria-hidden="true">${checkMark}</span>
        <div class="todo-body">
          <div class="todo-text">${escapeHtmlBasic(node.content)}</div>
          ${imagesHtml}
        </div>
        <time class="todo-time">${escapeHtmlBasic(meta)}</time>
      </div>
      ${childrenHtml}
    </div>
  `;
}

export function buildExportHtml(payload: ProjectExportPayload): string {
  const { project, todos, attachments, paragraphs, settings, exportedAt } = payload;
  const assetLookup = payload.assetLookup ?? {};
  const titleEsc = escapeHtmlBasic(project.title);
  const descEsc = escapeHtmlBasic(project.description.trim());

  const tree = buildTodoTree(todos, attachments, {
    incompleteSort: settings.todoIncompleteSort,
    completedSort: settings.todoCompletedSort,
  });

  let todoBodyHtml = '';
  if (tree.totalCount === 0) {
    todoBodyHtml = '<p class="empty-hint">暂无待办事项。</p>';
  } else {
    const incompleteHtml =
      tree.incomplete.length === 0
        ? '<p class="empty-hint">暂无未完成的一级待办。</p>'
        : tree.incomplete.map((root) => renderTodoHtmlNode(root, assetLookup)).join('');

    const completedSection = tree.showCompletedDivider
      ? `
        <div class="completed-divider">
          <span class="divider-line"></span>
          <span class="divider-pill">已完成 · ${tree.completedRootCount}</span>
          <span class="divider-line"></span>
        </div>
        <section class="todo-section completed-section">
          ${tree.completed.map((root) => renderTodoHtmlNode(root, assetLookup)).join('')}
        </section>
      `
      : '';

    todoBodyHtml = `
      <section class="todo-section">
        ${incompleteHtml}
      </section>
      ${completedSection}
    `;
  }

  const sorted = sortParagraphs(paragraphs);
  const hasEffectiveParagraphs = sorted.some((p) => p.content.trim().length > 0);
  const noteBodyHtml =
    sorted.length === 0 || !hasEffectiveParagraphs
      ? '<p class="empty-hint">暂无笔记内容。</p>'
      : `
        <section class="note-editor-sheet">
          ${sorted
            .map((p) => {
              const html = renderMarkdownSafe(p.content);
              return `
                <article class="note-paragraph-row">
                  <div class="note-content markdown-body">${html || '<p class="empty-para">(空段落)</p>'}</div>
                  <time class="note-time">${escapeHtmlBasic(formatTimestamp(p.createdAt))}</time>
                </article>
              `;
            })
            .join('')}
        </section>
      `;

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${titleEsc} - DevMemo 导出</title>
  <style>
    :root {
      color-scheme: light;
      --bg: #f8fafc;
      --card: #ffffff;
      --text: #1c2430;
      --muted: #64748b;
      --border: #d9e2ec;
      --note-divider: #e3e8f0;
      --accent: #2563eb;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 28px 20px;
      background: var(--bg);
      color: var(--text);
      font-family: "Segoe UI", "Microsoft YaHei UI", "PingFang SC", system-ui, sans-serif;
      line-height: 1.55;
    }
    .container {
      max-width: 980px;
      margin: 0 auto;
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 28px 32px;
    }
    .doc-header {
      border-bottom: 1px solid var(--border);
      padding-bottom: 16px;
      margin-bottom: 22px;
    }
    h1 {
      margin: 0;
      font-size: 24px;
      font-weight: 700;
      letter-spacing: -0.01em;
    }
    .section-heading {
      margin: 24px 0 12px;
      font-size: 16px;
      font-weight: 700;
      color: var(--text);
      padding-bottom: 6px;
      border-bottom: 1px solid var(--border);
    }
    .section-heading.is-first {
      margin-top: 0;
    }
    .doc-desc {
      margin: 8px 0 0;
      color: #334155;
      font-size: 13.5px;
      white-space: pre-wrap;
    }
    .doc-meta {
      margin-top: 10px;
      font-size: 12px;
      color: var(--muted);
      font-variant-numeric: tabular-nums;
      display: flex;
      gap: 16px;
      flex-wrap: wrap;
    }
    .empty-hint {
      color: var(--muted);
      font-style: italic;
      padding: 8px 0;
      margin: 0;
      font-size: 13px;
    }
    /* Todo styles */
    .todo-node {
      margin-bottom: 8px;
    }
    .todo-children {
      margin-left: 26px;
      margin-top: 6px;
      padding-left: 14px;
      border-left: 2px solid #e2e8f0;
    }
    .todo-row {
      display: grid;
      grid-template-columns: 22px 1fr auto;
      gap: 10px;
      align-items: start;
      padding: 9px 12px;
      border-radius: 8px;
      background: #f8fafc;
      border: 1px solid #e5ecf4;
    }
    .todo-check {
      width: 18px;
      height: 18px;
      margin-top: 2px;
      border-radius: 5px;
      border: 1.5px solid #94a3b8;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-size: 12px;
      font-weight: 700;
      color: #fff;
      background: #fff;
    }
    .is-completed > .todo-row .todo-check {
      background: #2563eb;
      border-color: #2563eb;
    }
    .is-completed > .todo-row .todo-text {
      text-decoration: line-through;
      color: var(--muted);
    }
    .todo-text {
      word-break: break-word;
      white-space: pre-wrap;
      font-size: 14px;
    }
    .todo-time {
      font-size: 12px;
      color: var(--muted);
      white-space: nowrap;
      font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
      font-variant-numeric: tabular-nums;
    }
    .todo-attachments {
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
      margin-top: 8px;
    }
    .att-card {
      margin: 0;
      border: 1px solid var(--border);
      border-radius: 6px;
      overflow: hidden;
      background: #fff;
      max-width: 240px;
    }
    .att-card img {
      display: block;
      max-width: 240px;
      max-height: 180px;
      object-fit: cover;
    }
    .att-card figcaption {
      font-size: 11px;
      color: var(--muted);
      padding: 4px 8px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .att-missing {
      font-size: 12px;
      color: var(--muted);
      font-style: italic;
    }
    .completed-divider {
      display: flex;
      align-items: center;
      gap: 12px;
      margin: 20px 0 14px;
    }
    .divider-line {
      flex: 1;
      height: 1px;
      background: var(--border);
    }
    .divider-pill {
      font-size: 12px;
      font-weight: 600;
      color: #475569;
      background: #f1f5f9;
      border: 1px solid #cbd5e1;
      border-radius: 999px;
      padding: 3px 12px;
    }
    /* Note unified compact sheet: fine dark horizontal dividers, no alternating stripes */
    .note-editor-sheet {
      background: #ffffff;
      border: 1px solid var(--border);
      border-radius: 6px;
      overflow: hidden;
    }
    .note-paragraph-row {
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto;
      gap: 14px;
      align-items: end;
      padding: 8px 14px;
      background: #ffffff;
      font-size: 14px;
      line-height: 22px;
    }
    .note-paragraph-row + .note-paragraph-row {
      border-top: 1px solid var(--note-divider);
    }
    .note-content {
      min-width: 0;
      word-break: break-word;
    }
    .note-time {
      text-align: right;
      font-size: 11.5px;
      color: #64748b;
      font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      min-width: 136px;
    }
    .empty-para {
      color: #94a3b8;
      margin: 0;
    }
    .markdown-body > *:first-child { margin-top: 0; }
    .markdown-body > *:last-child { margin-bottom: 0; }
    .markdown-body p { margin: 0 0 0.4em; }
    .markdown-body h1, .markdown-body h2, .markdown-body h3, .markdown-body h4 {
      margin: 0.35em 0 0.35em;
      line-height: 1.35;
    }
    .markdown-body code {
      font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
      font-size: 0.9em;
      background: rgba(15, 23, 42, 0.06);
      padding: 1.5px 5px;
      border-radius: 4px;
    }
    .markdown-body pre {
      background: #0f172a;
      color: #e2e8f0;
      padding: 10px 12px;
      border-radius: 6px;
      overflow-x: auto;
    }
    .markdown-body pre code {
      background: transparent;
      padding: 0;
      color: inherit;
    }
    .markdown-body blockquote {
      margin: 0.4em 0;
      padding: 3px 12px;
      border-left: 3px solid #60a5fa;
      color: #475569;
    }
    .markdown-body table {
      border-collapse: collapse;
      width: 100%;
      margin: 0.5em 0;
    }
    .markdown-body th, .markdown-body td {
      border: 1px solid #cbd5e1;
      padding: 5px 10px;
      text-align: left;
    }
    .markdown-body th {
      background: rgba(15, 23, 42, 0.04);
    }
    .doc-footer {
      margin-top: 24px;
      padding-top: 12px;
      border-top: 1px solid var(--border);
      font-size: 12px;
      color: var(--muted);
      text-align: right;
    }
  </style>
</head>
<body>
  <main class="container">
    <header class="doc-header">
      <h1>${titleEsc}</h1>
      ${descEsc ? `<p class="doc-desc">${descEsc}</p>` : ''}
      <div class="doc-meta">
        <span>创建：${escapeHtmlBasic(formatTimestamp(project.createdAt))}</span>
        <span>更新：${escapeHtmlBasic(formatTimestamp(project.updatedAt))}</span>
        <span>导出：${escapeHtmlBasic(formatTimestamp(exportedAt))}</span>
      </div>
    </header>
    <h2 class="section-heading is-first">待办事项</h2>
    ${todoBodyHtml}
    <h2 class="section-heading">笔记记录</h2>
    ${noteBodyHtml}
    <footer class="doc-footer">由 DevMemo（开发备忘录）导出 · 单文件离线可读</footer>
  </main>
</body>
</html>
`;
}

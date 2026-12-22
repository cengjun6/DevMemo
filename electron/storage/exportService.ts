import fs from 'node:fs';
import path from 'node:path';
import type { BrowserWindow } from 'electron';
import { dialog } from 'electron';
import type {
  ExportAttachmentAsset,
  ExportFormat,
  ExportResult,
} from '../../src/domain/models/types';
import {
  buildExportHtml,
  buildExportJson,
  buildExportMarkdown,
  sanitizeFileName,
} from '../../src/domain/services/exportFormatter';
import type { AttachmentStore } from './attachmentStore';
import type { SqliteStore } from './sqliteStore';

const FORMAT_FILTERS: Record<ExportFormat, { name: string; extensions: string[] }> = {
  md: { name: 'Markdown 文件', extensions: ['md'] },
  json: { name: 'JSON 文件', extensions: ['json'] },
  html: { name: 'HTML 网页文件', extensions: ['html'] },
};

export class ExportService {
  constructor(
    private readonly store: SqliteStore,
    private readonly attachmentStore: AttachmentStore,
  ) {}

  async exportProjectWithDialog(
    window: BrowserWindow | null,
    projectId: string,
    format: ExportFormat,
  ): Promise<ExportResult> {
    const project = this.store.getProject(projectId);
    if (!project) {
      return { canceled: false, error: '项目不存在或已被删除。' };
    }

    const baseName = sanitizeFileName(project.title);
    const filter = FORMAT_FILTERS[format];
    const dialogOptions = {
      title: `导出「${project.title}」`,
      defaultPath: `${baseName}.${format}`,
      filters: [filter],
    };
    const saveResult = window
      ? await dialog.showSaveDialog(window, dialogOptions)
      : await dialog.showSaveDialog(dialogOptions);

    if (saveResult.canceled || !saveResult.filePath) {
      return { canceled: true };
    }

    try {
      return this.exportProjectToPath(projectId, format, saveResult.filePath);
    } catch (err) {
      return {
        canceled: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  exportProjectToPath(
    projectId: string,
    format: ExportFormat,
    outputPath: string,
  ): ExportResult {
    const project = this.store.getProject(projectId);
    if (!project) {
      throw new Error('项目不存在或已被删除。');
    }

    const settings = this.store.getSettings();
    const todos = this.store.listTodosByProject(projectId);
    const attachments = this.store.listAttachmentsByProject(projectId);
    const paragraphs = this.store.listNoteParagraphsByProject(projectId);

    const exportedAt = Date.now();
    const parsedOut = path.parse(outputPath);
    fs.mkdirSync(parsedOut.dir, { recursive: true });

    const assetLookup: Record<string, ExportAttachmentAsset> = {};
    let assetsDir: string | undefined;
    let assetsDirName: string | undefined;
    let copiedAssetCount = 0;

    if (format === 'md' && attachments.length > 0) {
      assetsDirName = `${parsedOut.name}_assets`;
      assetsDir = path.join(parsedOut.dir, assetsDirName);
      for (const att of attachments) {
        const ext = path.extname(att.relativePath) || '.png';
        const exportFileName = `${att.id}${ext}`;
        const destFile = path.join(assetsDir, exportFileName);
        if (this.attachmentStore.copyToExportDir(att.relativePath, destFile)) {
          copiedAssetCount += 1;
        }
        assetLookup[att.id] = {
          attachmentId: att.id,
          fileName: att.fileName,
          relativePath: att.relativePath,
          mimeType: att.mimeType,
          exportFileName,
        };
      }
    } else if (format === 'html' && attachments.length > 0) {
      for (const att of attachments) {
        const dataUrl = this.attachmentStore.readAsDataUrl(att.relativePath, att.mimeType);
        assetLookup[att.id] = {
          attachmentId: att.id,
          fileName: att.fileName,
          relativePath: att.relativePath,
          mimeType: att.mimeType,
          exportFileName: path.basename(att.relativePath),
          dataUrl: dataUrl ?? undefined,
        };
      }
    }

    const payload = {
      project,
      todos,
      attachments,
      paragraphs,
      settings: {
        todoIncompleteSort: settings.todoIncompleteSort,
        todoCompletedSort: settings.todoCompletedSort,
      },
      exportedAt,
      assetsDirName,
      assetLookup,
    };

    let content = '';
    if (format === 'md') {
      content = buildExportMarkdown(payload);
    } else if (format === 'json') {
      content = buildExportJson(payload);
    } else {
      content = buildExportHtml(payload);
    }

    fs.writeFileSync(outputPath, content, 'utf8');

    return {
      canceled: false,
      filePath: outputPath,
      assetsDir,
      copiedAssetCount,
    };
  }
}

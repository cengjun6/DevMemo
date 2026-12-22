import type {
  NoteParagraph,
  TodoAttachment,
  TodoItem,
  TodoTreeNode,
} from '../models/types';
import { buildTodoTree } from './todoTreeEngine';

/**
 * 按查询词与「显示归档」开关过滤并排序笔记段落。
 * - 非搜索态：尊重 showArchived，保持 orderIndex ASC 文档顺序；
 * - 搜索态：自动包含已归档段落，大小写不敏感匹配 content，
 *   结果未归档靠前、已归档靠后，同组按 createdAt DESC，平局按 id ASC。
 */
export function filterAndSortNoteParagraphs(
  paragraphs: NoteParagraph[],
  query: string,
  showArchived: boolean,
): NoteParagraph[] {
  const q = query.trim().toLowerCase();
  const active = paragraphs.filter((p) => p.deletedAt === null);

  if (!q) {
    return active
      .filter((p) => (showArchived ? true : !p.isArchived))
      .sort(
        (a, b) =>
          a.orderIndex - b.orderIndex ||
          a.createdAt - b.createdAt ||
          a.id.localeCompare(b.id),
      );
  }

  return active
    .filter((p) => p.content.toLowerCase().includes(q))
    .sort((a, b) => {
      const archivedDiff = Number(a.isArchived) - Number(b.isArchived);
      if (archivedDiff !== 0) return archivedDiff;
      const createdDiff = b.createdAt - a.createdAt;
      if (createdDiff !== 0) return createdDiff;
      return a.id.localeCompare(b.id);
    });
}

export interface TodoSearchResult {
  incomplete: TodoTreeNode[];
  completed: TodoTreeNode[];
  matchedTodoIds: Set<string>;
  totalMatchedCount: number;
  completedRootCount: number;
  showCompletedDivider: boolean;
}

function compareSearchNodes(a: TodoTreeNode, b: TodoTreeNode): number {
  const completedDiff = Number(a.isCompleted) - Number(b.isCompleted);
  if (completedDiff !== 0) return completedDiff;
  const createdDiff = b.createdAt - a.createdAt;
  if (createdDiff !== 0) return createdDiff;
  return a.id.localeCompare(b.id);
}

/**
 * 搜索全量未删除待办（含已完成），剪枝保留命中的根节点及命中路径分支，
 * 返回未完成靠前、已完成靠后，两组内部严格按 createdAt DESC 排列的结果。
 */
export function searchTodoTree(
  items: TodoItem[],
  attachments: TodoAttachment[],
  query: string,
): TodoSearchResult {
  const q = query.trim().toLowerCase();
  const matchedTodoIds = new Set<string>();

  if (!q) {
    return {
      incomplete: [],
      completed: [],
      matchedTodoIds,
      totalMatchedCount: 0,
      completedRootCount: 0,
      showCompletedDivider: false,
    };
  }

  const fullTree = buildTodoTree(items, attachments, {
    incompleteSort: 'desc',
    completedSort: 'desc',
  });

  const pruneNode = (node: TodoTreeNode): TodoTreeNode | null => {
    const selfMatch = node.content.toLowerCase().includes(q);
    if (selfMatch) {
      matchedTodoIds.add(node.id);
    }

    const prunedChildren: TodoTreeNode[] = [];
    for (const child of node.children) {
      const kept = pruneNode(child);
      if (kept) {
        prunedChildren.push(kept);
      }
    }

    if (!selfMatch && prunedChildren.length === 0) {
      return null;
    }

    prunedChildren.sort(compareSearchNodes);

    return {
      ...node,
      children: prunedChildren,
    };
  };

  const allRoots = [...fullTree.incomplete, ...fullTree.completed];
  const incomplete: TodoTreeNode[] = [];
  const completed: TodoTreeNode[] = [];

  for (const root of allRoots) {
    const kept = pruneNode(root);
    if (!kept) continue;
    if (kept.isCompleted) {
      completed.push(kept);
    } else {
      incomplete.push(kept);
    }
  }

  incomplete.sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id));
  completed.sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id));

  return {
    incomplete,
    completed,
    matchedTodoIds,
    totalMatchedCount: matchedTodoIds.size,
    completedRootCount: completed.length,
    showCompletedDivider: completed.length >= 1,
  };
}

import {
  MAX_TODO_DEPTH,
  type NoteParagraph,
  type Project,
  type ProjectMode,
  type SortOrder,
  type TodoAttachment,
  type TodoItem,
  type TodoTreeNode,
} from '../models/types';

export { MAX_TODO_DEPTH };

export class TodoDepthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TodoDepthError';
  }
}

export class ProjectModeImmutableError extends Error {
  constructor(currentMode: ProjectMode, attemptedMode: ProjectMode) {
    super(
      `Project mode is immutable and cannot be changed from "${currentMode}" to "${attemptedMode}".`,
    );
    this.name = 'ProjectModeImmutableError';
  }
}

export function assertImmutableProjectMode(
  currentMode: ProjectMode,
  attemptedMode?: ProjectMode,
): void {
  if (attemptedMode !== undefined && attemptedMode !== currentMode) {
    throw new ProjectModeImmutableError(currentMode, attemptedMode);
  }
}

export function computeChildDepth(parentDepth: number | null): 1 | 2 | 3 {
  if (parentDepth === null) {
    return 1;
  }
  if (!Number.isInteger(parentDepth) || parentDepth < 1) {
    throw new TodoDepthError(`Invalid parent depth: ${parentDepth}`);
  }
  if (parentDepth >= MAX_TODO_DEPTH) {
    throw new TodoDepthError(
      `Cannot create todo child below depth ${MAX_TODO_DEPTH} (MAX_TODO_DEPTH=${MAX_TODO_DEPTH}).`,
    );
  }
  return (parentDepth + 1) as 1 | 2 | 3;
}

function compareByCreatedAt(a: TodoItem, b: TodoItem, order: SortOrder): number {
  const diff = a.createdAt - b.createdAt;
  if (diff !== 0) {
    return order === 'asc' ? diff : -diff;
  }
  return a.id.localeCompare(b.id);
}

export interface GroupedTodoTree {
  incomplete: TodoTreeNode[];
  completed: TodoTreeNode[];
  showCompletedDivider: boolean;
  completedRootCount: number;
  totalCount: number;
  incompleteCount: number;
  completedCount: number;
}

export function buildTodoTree(
  items: TodoItem[],
  attachments: TodoAttachment[],
  options: { incompleteSort: SortOrder; completedSort: SortOrder },
): GroupedTodoTree {
  const activeItems = items.filter((item) => item.deletedAt === null);
  const activeAttachments = attachments.filter((att) => att.deletedAt === null);

  const attachmentsByTodo = new Map<string, TodoAttachment[]>();
  for (const att of activeAttachments) {
    const list = attachmentsByTodo.get(att.todoId) ?? [];
    list.push(att);
    attachmentsByTodo.set(att.todoId, list);
  }
  for (const list of attachmentsByTodo.values()) {
    list.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  }

  const childrenByParent = new Map<string, TodoItem[]>();
  const roots: TodoItem[] = [];

  for (const item of activeItems) {
    if (item.depth === 1 || item.parentId === null) {
      roots.push(item);
    } else {
      const list = childrenByParent.get(item.parentId) ?? [];
      list.push(item);
      childrenByParent.set(item.parentId, list);
    }
  }

  const buildNode = (item: TodoItem): TodoTreeNode => {
    const rawChildren = childrenByParent.get(item.id) ?? [];
    // Children (Level 2 / Level 3) always sort by created_at ASC for coherent timeline reading.
    const sortedChildren = [...rawChildren].sort((a, b) => compareByCreatedAt(a, b, 'asc'));
    const children = sortedChildren.map(buildNode);
    const allChildrenCompleted =
      children.length > 0 && children.every((child) => child.isCompleted);

    return {
      ...item,
      children,
      attachments: attachmentsByTodo.get(item.id) ?? [],
      allChildrenCompleted,
    };
  };

  const incompleteRoots = roots
    .filter((item) => !item.isCompleted)
    .sort((a, b) => compareByCreatedAt(a, b, options.incompleteSort));
  const completedRoots = roots
    .filter((item) => item.isCompleted)
    .sort((a, b) => compareByCreatedAt(a, b, options.completedSort));

  const incomplete = incompleteRoots.map(buildNode);
  const completed = completedRoots.map(buildNode);

  const stats = countTodoStats(activeItems);

  return {
    incomplete,
    completed,
    showCompletedDivider: completed.length >= 1,
    completedRootCount: completed.length,
    totalCount: stats.total,
    incompleteCount: stats.incomplete,
    completedCount: stats.completed,
  };
}

export function collectSubtreeIds(items: TodoItem[], rootId: string): string[] {
  const childrenMap = new Map<string, string[]>();
  for (const item of items) {
    if (item.deletedAt !== null || !item.parentId) continue;
    const list = childrenMap.get(item.parentId) ?? [];
    list.push(item.id);
    childrenMap.set(item.parentId, list);
  }

  const result: string[] = [];
  const visited = new Set<string>();
  const stack: string[] = [rootId];

  while (stack.length > 0) {
    const current = stack.pop()!;
    if (visited.has(current)) continue;
    visited.add(current);
    result.push(current);
    const children = childrenMap.get(current);
    if (children) {
      for (const childId of children) {
        stack.push(childId);
      }
    }
  }

  return result;
}

export function shouldAutoCompleteParent(items: TodoItem[], parentId: string): boolean {
  const children = items.filter((item) => item.deletedAt === null && item.parentId === parentId);
  if (children.length === 0) return false;
  return children.every((child) => child.isCompleted);
}

export function countTodoStats(items: TodoItem[]): {
  total: number;
  incomplete: number;
  completed: number;
} {
  let total = 0;
  let completed = 0;
  for (const item of items) {
    if (item.deletedAt !== null) continue;
    total += 1;
    if (item.isCompleted) completed += 1;
  }
  return {
    total,
    incomplete: total - completed,
    completed,
  };
}

export function getProjectDisplayStats(
  project: Pick<Project, 'mode'>,
  todos: TodoItem[],
  paragraphs: NoteParagraph[],
): string {
  if (project.mode === 'note') {
    const count = paragraphs.filter((p) => p.deletedAt === null).length;
    return `${count} 段`;
  }
  const { incomplete, total } = countTodoStats(todos);
  return `${incomplete}/${total}`;
}

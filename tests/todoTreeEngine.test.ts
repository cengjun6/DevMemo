import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LEFT_PANE_RATIO,
  MAX_LEFT_PANE_RATIO,
  MAX_TODO_DEPTH,
  MIN_LEFT_PANE_RATIO,
  clampLeftPaneRatio,
  type TodoAttachment,
  type TodoItem,
} from '../src/domain/models/types';
import {
  ProjectModeImmutableError,
  TodoDepthError,
  assertImmutableProjectMode,
  buildTodoTree,
  collectSubtreeIds,
  computeChildDepth,
  shouldAutoCompleteParent,
} from '../src/domain/services/todoTreeEngine';

function makeTodo(overrides: Partial<TodoItem> & { id: string; content: string }): TodoItem {
  return {
    projectId: 'proj-1',
    parentId: null,
    depth: 1,
    isCompleted: false,
    completedAt: null,
    createdAt: 1000,
    updatedAt: 1000,
    deletedAt: null,
    syncVersion: 0,
    syncStatus: 'local',
    ...overrides,
  };
}

function makeAttachment(
  overrides: Partial<TodoAttachment> & { id: string; todoId: string },
): TodoAttachment {
  return {
    projectId: 'proj-1',
    fileName: 'shot.png',
    relativePath: `attachments/proj-1/${overrides.id}.png`,
    mimeType: 'image/png',
    fileSize: 1234,
    createdAt: 2000,
    deletedAt: null,
    syncVersion: 0,
    syncStatus: 'local',
    ...overrides,
  };
}

describe('todoTreeEngine', () => {
  it('enforces MAX_TODO_DEPTH = 3 and rejects level 4', () => {
    expect(MAX_TODO_DEPTH).toBe(3);
    expect(computeChildDepth(null)).toBe(1);
    expect(computeChildDepth(1)).toBe(2);
    expect(computeChildDepth(2)).toBe(3);
    expect(() => computeChildDepth(3)).toThrow(TodoDepthError);
    expect(() => computeChildDepth(4)).toThrow(TodoDepthError);
    expect(() => computeChildDepth(0)).toThrow(TodoDepthError);
  });

  it('rejects mutating project mode', () => {
    expect(() => assertImmutableProjectMode('todo', 'todo')).not.toThrow();
    expect(() => assertImmutableProjectMode('note', undefined)).not.toThrow();
    expect(() => assertImmutableProjectMode('todo', 'note')).toThrow(ProjectModeImmutableError);
    expect(() => assertImmutableProjectMode('note', 'todo')).toThrow(ProjectModeImmutableError);
  });

  it('clamps left pane ratio strictly within [0.25, 0.333]', () => {
    expect(clampLeftPaneRatio(0.1)).toBe(MIN_LEFT_PANE_RATIO);
    expect(clampLeftPaneRatio(0.5)).toBe(MAX_LEFT_PANE_RATIO);
    expect(clampLeftPaneRatio(0.28)).toBe(0.28);
    expect(clampLeftPaneRatio(Number.NaN)).toBe(DEFAULT_LEFT_PANE_RATIO);
  });

  it('shows completed divider only when >= 1 root todo is completed', () => {
    const items = [
      makeTodo({ id: 'a', content: 'A', createdAt: 100 }),
      makeTodo({ id: 'b', parentId: 'a', depth: 2, content: 'B', isCompleted: true, createdAt: 150 }),
    ];

    const groupedNoCompletedRoot = buildTodoTree(items, [], {
      incompleteSort: 'asc',
      completedSort: 'desc',
    });
    expect(groupedNoCompletedRoot.showCompletedDivider).toBe(false);
    expect(groupedNoCompletedRoot.completedRootCount).toBe(0);

    const itemsWithCompletedRoot = [
      ...items,
      makeTodo({ id: 'c', content: 'C', isCompleted: true, completedAt: 500, createdAt: 200 }),
    ];
    const groupedWithDivider = buildTodoTree(itemsWithCompletedRoot, [], {
      incompleteSort: 'asc',
      completedSort: 'desc',
    });
    expect(groupedWithDivider.showCompletedDivider).toBe(true);
    expect(groupedWithDivider.completedRootCount).toBe(1);
  });

  it('sorts incomplete asc, completed desc, and children always created_at asc', () => {
    const items = [
      makeTodo({ id: 'i1', content: 'Inc Old', createdAt: 100 }),
      makeTodo({ id: 'i2', content: 'Inc New', createdAt: 300 }),
      makeTodo({ id: 'c1', content: 'Done Old', isCompleted: true, createdAt: 150 }),
      makeTodo({ id: 'c2', content: 'Done New', isCompleted: true, createdAt: 400 }),
      makeTodo({ id: 'ch2', parentId: 'i1', depth: 2, content: 'Child 2', createdAt: 220 }),
      makeTodo({ id: 'ch1', parentId: 'i1', depth: 2, content: 'Child 1', createdAt: 110 }),
    ];

    const g1 = buildTodoTree(items, [makeAttachment({ id: 'att1', todoId: 'ch1' })], {
      incompleteSort: 'asc',
      completedSort: 'desc',
    });
    expect(g1.incomplete.map((n) => n.id)).toEqual(['i1', 'i2']);
    expect(g1.completed.map((n) => n.id)).toEqual(['c2', 'c1']);
    expect(g1.incomplete[0].children.map((n) => n.id)).toEqual(['ch1', 'ch2']);
    expect(g1.incomplete[0].children[0].attachments).toHaveLength(1);

    const g2 = buildTodoTree(items, [], {
      incompleteSort: 'desc',
      completedSort: 'asc',
    });
    expect(g2.incomplete.map((n) => n.id)).toEqual(['i2', 'i1']);
    expect(g2.completed.map((n) => n.id)).toEqual(['c1', 'c2']);
    // Children remain created_at ASC regardless of root sort settings
    expect(g2.incomplete[1].children.map((n) => n.id)).toEqual(['ch1', 'ch2']);
  });

  it('collects subtree IDs for cascade soft-deletion and detects auto-complete parent', () => {
    const items = [
      makeTodo({ id: 'r', content: 'Root' }),
      makeTodo({ id: 'c1', parentId: 'r', depth: 2, content: 'C1', isCompleted: true }),
      makeTodo({ id: 'c2', parentId: 'r', depth: 2, content: 'C2', isCompleted: true }),
      makeTodo({ id: 'gc', parentId: 'c1', depth: 3, content: 'GC' }),
      makeTodo({ id: 'other', content: 'Other' }),
    ];

    const subtree = collectSubtreeIds(items, 'r').sort();
    expect(subtree).toEqual(['c1', 'c2', 'gc', 'r']);
    expect(shouldAutoCompleteParent(items, 'r')).toBe(true);
    expect(shouldAutoCompleteParent(items, 'other')).toBe(false);
  });
});

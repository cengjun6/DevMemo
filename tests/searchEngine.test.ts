import { describe, expect, it } from 'vitest';
import type { NoteParagraph, TodoAttachment, TodoItem } from '../src/domain/models/types';
import { filterAndSortNoteParagraphs, searchTodoTree } from '../src/domain/services/searchEngine';

function makeNote(partial: Partial<NoteParagraph> & Pick<NoteParagraph, 'id' | 'content' | 'orderIndex' | 'createdAt'>): NoteParagraph {
  return {
    projectId: 'p1',
    isArchived: false,
    archivedAt: null,
    updatedAt: partial.createdAt,
    deletedAt: null,
    syncVersion: 0,
    syncStatus: 'local',
    ...partial,
  };
}

function makeTodo(partial: Partial<TodoItem> & Pick<TodoItem, 'id' | 'content' | 'createdAt'>): TodoItem {
  return {
    projectId: 'p1',
    parentId: null,
    depth: 1,
    isCompleted: false,
    completedAt: null,
    updatedAt: partial.createdAt,
    deletedAt: null,
    syncVersion: 0,
    syncStatus: 'local',
    ...partial,
  };
}

describe('searchEngine', () => {
  describe('filterAndSortNoteParagraphs', () => {
    const notes: NoteParagraph[] = [
      makeNote({ id: 'n1', content: 'Alpha 旧未归档', orderIndex: 0, createdAt: 100 }),
      makeNote({ id: 'n2', content: 'Alpha 已归档较新', orderIndex: 1, createdAt: 500, isArchived: true, archivedAt: 600 }),
      makeNote({ id: 'n3', content: 'ALPHA 新未归档', orderIndex: 2, createdAt: 300 }),
      makeNote({ id: 'n4', content: 'Alpha 已归档较旧', orderIndex: 3, createdAt: 200, isArchived: true, archivedAt: 250 }),
      makeNote({ id: 'n5', content: 'Beta 不匹配', orderIndex: 4, createdAt: 400 }),
      makeNote({ id: 'n6', content: 'Alpha 已删除', orderIndex: 5, createdAt: 999, deletedAt: 1000 }),
    ];

    it('respects showArchived and preserves orderIndex ASC when query is blank', () => {
      const hiddenArchived = filterAndSortNoteParagraphs(notes, '   ', false);
      expect(hiddenArchived.map((n) => n.id)).toEqual(['n1', 'n3', 'n5']);

      const withArchived = filterAndSortNoteParagraphs(notes, '', true);
      expect(withArchived.map((n) => n.id)).toEqual(['n1', 'n2', 'n3', 'n4', 'n5']);
    });

    it('auto-includes archived notes, matches case-insensitively, puts unarchived first, and sorts each group by createdAt DESC', () => {
      const res = filterAndSortNoteParagraphs(notes, 'alpha', false);
      expect(res.map((n) => n.id)).toEqual(['n3', 'n1', 'n2', 'n4']);
    });
  });

  describe('searchTodoTree', () => {
    const todos: TodoItem[] = [
      makeTodo({ id: 'r1', content: '旧未完成根', createdAt: 100 }),
      makeTodo({ id: 'r1-c1', parentId: 'r1', depth: 2, content: '无关子项', createdAt: 110 }),
      makeTodo({ id: 'r1-c2', parentId: 'r1', depth: 2, content: '命中 API 子项', createdAt: 120 }),
      makeTodo({ id: 'r1-c2-g1', parentId: 'r1-c2', depth: 3, content: '无关孙项', createdAt: 130 }),

      makeTodo({ id: 'r2', content: '新未完成根 API', createdAt: 400 }),
      makeTodo({ id: 'r2-c1', parentId: 'r2', depth: 2, content: '其他子项', createdAt: 410 }),

      makeTodo({ id: 'r3', content: '旧已完成根 API', createdAt: 200, isCompleted: true, completedAt: 250 }),
      makeTodo({ id: 'r4', content: '新已完成根', createdAt: 500, isCompleted: true, completedAt: 550 }),
      makeTodo({ id: 'r4-c1', parentId: 'r4', depth: 2, content: '已完成的 api 子项', createdAt: 510, isCompleted: true }),

      makeTodo({ id: 'r5', content: '完全无关根', createdAt: 600 }),
      makeTodo({ id: 'r6', content: '已删除 API', createdAt: 700, deletedAt: 800 }),
    ];
    const attachments: TodoAttachment[] = [];

    it('returns empty results when query is blank', () => {
      const res = searchTodoTree(todos, attachments, '  ');
      expect(res.incomplete).toHaveLength(0);
      expect(res.completed).toHaveLength(0);
      expect(res.matchedTodoIds.size).toBe(0);
      expect(res.totalMatchedCount).toBe(0);
    });

    it('includes completed todos, groups incomplete before completed, sorts DESC by createdAt, and prunes branches', () => {
      const res = searchTodoTree(todos, attachments, 'api');

      expect(res.incomplete.map((n) => n.id)).toEqual(['r2', 'r1']);
      expect(res.completed.map((n) => n.id)).toEqual(['r4', 'r3']);
      expect(res.showCompletedDivider).toBe(true);
      expect(res.completedRootCount).toBe(2);

      // Matched branches pruned accurately
      expect(res.incomplete[0].children).toHaveLength(0);
      expect(res.incomplete[1].children.map((c) => c.id)).toEqual(['r1-c2']);
      expect(res.incomplete[1].children[0].children).toHaveLength(0);
      expect(res.completed[0].children.map((c) => c.id)).toEqual(['r4-c1']);
      expect(res.completed[1].children).toHaveLength(0);

      expect(Array.from(res.matchedTodoIds).sort()).toEqual(['r1-c2', 'r2', 'r3', 'r4-c1']);
      expect(res.totalMatchedCount).toBe(4);
    });
  });
});

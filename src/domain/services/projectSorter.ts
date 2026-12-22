import type { Project, ProjectSortBy, SortOrder } from '../models/types';

export function sortProjects<T extends Project>(
  projects: readonly T[],
  sortBy: ProjectSortBy,
  sortOrder: SortOrder,
): T[] {
  const dir = sortOrder === 'asc' ? 1 : -1;
  return [...projects].sort((a, b) => {
    // 1. Pinned projects always stay above unpinned projects regardless of sort mode or direction
    if (a.isPinned !== b.isPinned) {
      return a.isPinned ? -1 : 1;
    }

    // 2. Manual drag order inside the same pin group
    if (sortBy === 'manual') {
      const orderDiff = a.manualOrder - b.manualOrder;
      if (orderDiff !== 0) return orderDiff;
      const createdDiff = b.createdAt - a.createdAt;
      if (createdDiff !== 0) return createdDiff;
      return a.id.localeCompare(b.id);
    }

    // 3. Standard field-based sort inside the same pin group
    let diff = 0;
    if (sortBy === 'title') {
      diff = a.title.localeCompare(b.title, 'zh-CN', {
        numeric: true,
        sensitivity: 'base',
      });
    } else if (sortBy === 'updated_at') {
      diff = a.updatedAt - b.updatedAt;
    } else {
      diff = a.createdAt - b.createdAt;
    }
    if (diff !== 0) {
      return diff * dir;
    }

    // 4. Tie-breaker for pinned projects: most recently pinned first
    if (a.isPinned && b.isPinned) {
      const pinDiff = (b.pinnedAt ?? 0) - (a.pinnedAt ?? 0);
      if (pinDiff !== 0) return pinDiff;
    }

    const titleDiff = a.title.localeCompare(b.title, 'zh-CN', {
      numeric: true,
      sensitivity: 'base',
    });
    if (titleDiff !== 0) return titleDiff;
    return a.id.localeCompare(b.id);
  });
}

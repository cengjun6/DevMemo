import { describe, expect, it } from 'vitest';
import type { Project } from '../src/domain/models/types';
import { sortProjects } from '../src/domain/services/projectSorter';

function makeProject(overrides: Partial<Project> & { id: string; title: string }): Project {
  return {
    description: '',
    mode: 'todo',
    lastTab: 'todo',
    isPinned: false,
    pinnedAt: null,
    manualOrder: 0,
    createdAt: 1000,
    updatedAt: 1000,
    deletedAt: null,
    syncVersion: 0,
    syncStatus: 'local',
    ...overrides,
  };
}

describe('projectSorter', () => {
  const sample: Project[] = [
    makeProject({ id: 'p1', title: 'Alpha 10', createdAt: 100, updatedAt: 500, manualOrder: 2 }),
    makeProject({ id: 'p2', title: 'Alpha 2', createdAt: 300, updatedAt: 200, manualOrder: 0 }),
    makeProject({ id: 'p3', title: 'Beta', createdAt: 200, updatedAt: 400, manualOrder: 1 }),
  ];

  it('sorts by created_at asc/desc', () => {
    expect(sortProjects(sample, 'created_at', 'asc').map((p) => p.id)).toEqual(['p1', 'p3', 'p2']);
    expect(sortProjects(sample, 'created_at', 'desc').map((p) => p.id)).toEqual(['p2', 'p3', 'p1']);
  });

  it('sorts by updated_at asc/desc', () => {
    expect(sortProjects(sample, 'updated_at', 'asc').map((p) => p.id)).toEqual(['p2', 'p3', 'p1']);
    expect(sortProjects(sample, 'updated_at', 'desc').map((p) => p.id)).toEqual(['p1', 'p3', 'p2']);
  });

  it('sorts by title with natural numeric order', () => {
    expect(sortProjects(sample, 'title', 'asc').map((p) => p.id)).toEqual(['p2', 'p1', 'p3']);
    expect(sortProjects(sample, 'title', 'desc').map((p) => p.id)).toEqual(['p3', 'p1', 'p2']);
  });

  it('sorts by manual order ascending', () => {
    expect(sortProjects(sample, 'manual', 'asc').map((p) => p.id)).toEqual(['p2', 'p3', 'p1']);
    expect(sortProjects(sample, 'manual', 'desc').map((p) => p.id)).toEqual(['p2', 'p3', 'p1']);
  });

  it('always keeps pinned projects above unpinned across all sort modes and directions', () => {
    const withPins: Project[] = [
      makeProject({
        id: 'u-top',
        title: 'Zeta',
        createdAt: 900,
        updatedAt: 900,
        manualOrder: 0,
        isPinned: false,
      }),
      makeProject({
        id: 'pin-a',
        title: 'Middle',
        createdAt: 200,
        updatedAt: 100,
        manualOrder: 1,
        isPinned: true,
        pinnedAt: 500,
      }),
      makeProject({
        id: 'u-bot',
        title: 'Alpha',
        createdAt: 100,
        updatedAt: 200,
        manualOrder: 2,
        isPinned: false,
      }),
      makeProject({
        id: 'pin-b',
        title: 'Beta',
        createdAt: 150,
        updatedAt: 300,
        manualOrder: 0,
        isPinned: true,
        pinnedAt: 800,
      }),
    ];

    for (const sortBy of ['manual', 'created_at', 'updated_at', 'title'] as const) {
      for (const order of ['asc', 'desc'] as const) {
        const ids = sortProjects(withPins, sortBy, order).map((p) => p.id);
        expect(new Set(ids.slice(0, 2))).toEqual(new Set(['pin-a', 'pin-b']));
        expect(new Set(ids.slice(2))).toEqual(new Set(['u-top', 'u-bot']));
      }
    }

    // Manual order within pinned group
    expect(sortProjects(withPins, 'manual', 'asc').map((p) => p.id)).toEqual([
      'pin-b',
      'pin-a',
      'u-top',
      'u-bot',
    ]);
  });
});

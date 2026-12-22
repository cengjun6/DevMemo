import type { NoteParagraph, Project, TodoAttachment, TodoItem, UserProfile } from '../domain/models/types';

export type SyncState = 'offline' | 'idle' | 'syncing' | 'error';

export interface IAuthProvider {
  getProfile(): Promise<UserProfile>;
  signIn(credentials: Record<string, string>): Promise<UserProfile>;
  signOut(): Promise<void>;
}

export interface SyncChangeBatch {
  sinceCursor: string | null;
  projects: Project[];
  todoItems: TodoItem[];
  todoAttachments: TodoAttachment[];
  noteParagraphs: NoteParagraph[];
}

export interface SyncConflict {
  entityId: string;
  entityType: 'project' | 'todo_item' | 'todo_attachment' | 'note_paragraph';
  resolution: 'local_wins' | 'remote_wins';
}

export interface SyncResult {
  newCursor: string;
  pushedCount: number;
  pulledCount: number;
  conflicts: SyncConflict[];
}

export interface ISyncProvider {
  getState(): SyncState;
  pushChanges(batch: SyncChangeBatch): Promise<SyncResult>;
  pullChanges(sinceCursor: string | null): Promise<SyncChangeBatch>;
  syncNow(): Promise<SyncResult>;
}

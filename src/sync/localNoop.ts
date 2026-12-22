import type { UserProfile } from '../domain/models/types';
import type { IAuthProvider, ISyncProvider, SyncChangeBatch, SyncResult, SyncState } from './interfaces';

export class LocalNoOpSyncProvider implements ISyncProvider {
  getState(): SyncState {
    return 'offline';
  }

  async pushChanges(_batch: SyncChangeBatch): Promise<SyncResult> {
    return {
      newCursor: 'local-noop',
      pushedCount: 0,
      pulledCount: 0,
      conflicts: [],
    };
  }

  async pullChanges(sinceCursor: string | null): Promise<SyncChangeBatch> {
    return {
      sinceCursor,
      projects: [],
      todoItems: [],
      todoAttachments: [],
      noteParagraphs: [],
    };
  }

  async syncNow(): Promise<SyncResult> {
    return {
      newCursor: 'local-noop',
      pushedCount: 0,
      pulledCount: 0,
      conflicts: [],
    };
  }
}

export class LocalNoOpAuthProvider implements IAuthProvider {
  constructor(private readonly profileLoader: () => Promise<UserProfile>) {}

  async getProfile(): Promise<UserProfile> {
    return this.profileLoader();
  }

  async signIn(_credentials: Record<string, string>): Promise<UserProfile> {
    throw new Error('云同步与账号登录功能尚未接入，当前仅支持本地离线模式。');
  }

  async signOut(): Promise<void> {
    // No-op in local offline mode
  }
}

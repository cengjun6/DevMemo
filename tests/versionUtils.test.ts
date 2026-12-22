import { describe, expect, it } from 'vitest';
import {
  checkDataCompatibility,
  compareAppVersion,
  parseAppVersion,
} from '../src/domain/services/versionUtils';

describe('versionUtils', () => {
  it('parses version strings with optional version_/v prefix and prerelease tag', () => {
    expect(parseAppVersion('version_0.0.1-c')).toEqual({
      raw: 'version_0.0.1-c',
      major: 0,
      minor: 0,
      patch: 1,
      prerelease: 'c',
    });
    expect(parseAppVersion('v1.0.0-a')).toEqual({
      raw: 'v1.0.0-a',
      major: 1,
      minor: 0,
      patch: 0,
      prerelease: 'a',
    });
    expect(parseAppVersion('1.0.0')).toEqual({
      raw: '1.0.0',
      major: 1,
      minor: 0,
      patch: 0,
      prerelease: null,
    });
    expect(parseAppVersion('invalid')).toBeNull();
    expect(parseAppVersion('')).toBeNull();
  });

  it('orders versions monotonically across prerelease and stable releases', () => {
    const ordered = [
      'version_0.0.1-a',
      'version_0.0.1-b',
      'version_0.0.1-c',
      'version_1.0.0-a',
      'version_1.0.0-b',
      'version_1.0.0',
      'version_1.0.1-a',
      'version_2.0.0-a',
    ];

    for (let i = 0; i < ordered.length; i += 1) {
      expect(compareAppVersion(ordered[i], ordered[i])).toBe(0);
      for (let j = i + 1; j < ordered.length; j += 1) {
        expect(compareAppVersion(ordered[i], ordered[j])).toBe(-1);
        expect(compareAppVersion(ordered[j], ordered[i])).toBe(1);
      }
    }

    expect(compareAppVersion('v1.0.0-a', 'version_1.0.0-a')).toBe(0);
    expect(compareAppVersion('1.0.0-a', 'version_1.0.0-a')).toBe(0);
    expect(compareAppVersion('1.0.0-2', '1.0.0-10')).toBe(-1);
    expect(compareAppVersion('bad', 'version_1.0.0-a')).toBeNull();
  });

  it('enforces unidirectional compatibility (newer accepts older, older rejects newer)', () => {
    // Newer app accepts older data
    expect(checkDataCompatibility(1, 'version_0.0.1-c', 2, 'version_1.0.0-a').compatible).toBe(
      true,
    );
    expect(checkDataCompatibility(0, null, 2, 'version_1.0.0-a').compatible).toBe(true);
    // Same version accepted
    expect(checkDataCompatibility(2, 'version_1.0.0-a', 2, 'version_1.0.0-a').compatible).toBe(
      true,
    );

    // Older app rejects newer schema version
    const newerSchema = checkDataCompatibility(3, 'version_1.0.0-a', 2, 'version_1.0.0-a');
    expect(newerSchema.compatible).toBe(false);
    expect(newerSchema.reason).toContain('旧版不兼容新版');

    // Older app rejects newer app version even with same schema version
    const newerApp = checkDataCompatibility(2, 'version_1.0.0-b', 2, 'version_1.0.0-a');
    expect(newerApp.compatible).toBe(false);
    expect(newerApp.reason).toContain('version_1.0.0-b');

    // Older app rejects future major version
    const futureMajor = checkDataCompatibility(99, 'version_2.0.0-a', 2, 'version_1.0.0-a');
    expect(futureMajor.compatible).toBe(false);
    expect(futureMajor.reason).toContain('version_2.0.0-a');
  });
});

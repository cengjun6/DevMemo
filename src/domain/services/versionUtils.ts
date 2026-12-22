import { APP_VERSION, CURRENT_DB_SCHEMA_VERSION } from '../models/types';

export interface ParsedAppVersion {
  raw: string;
  major: number;
  minor: number;
  patch: number;
  prerelease: string | null;
}

export interface DataCompatibilityResult {
  compatible: boolean;
  reason?: string;
}

const APP_VERSION_REGEX = /^(?:version_|v)?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/i;

export function parseAppVersion(raw: string): ParsedAppVersion | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const match = APP_VERSION_REGEX.exec(trimmed);
  if (!match) return null;

  const major = Number.parseInt(match[1], 10);
  const minor = Number.parseInt(match[2], 10);
  const patch = Number.parseInt(match[3], 10);
  if (!Number.isFinite(major) || !Number.isFinite(minor) || !Number.isFinite(patch)) {
    return null;
  }

  const prerelease = match[4] && match[4].length > 0 ? match[4] : null;
  return {
    raw: trimmed,
    major,
    minor,
    patch,
    prerelease,
  };
}

function comparePrereleaseSegments(a: string, b: string): -1 | 0 | 1 {
  const segA = a.split('.');
  const segB = b.split('.');
  const maxLen = Math.max(segA.length, segB.length);

  for (let i = 0; i < maxLen; i += 1) {
    const partA = segA[i];
    const partB = segB[i];
    if (partA === undefined) return -1;
    if (partB === undefined) return 1;

    const isNumA = /^\d+$/.test(partA);
    const isNumB = /^\d+$/.test(partB);

    if (isNumA && isNumB) {
      const numA = Number.parseInt(partA, 10);
      const numB = Number.parseInt(partB, 10);
      if (numA < numB) return -1;
      if (numA > numB) return 1;
      continue;
    }

    // SemVer: numeric identifiers have lower precedence than non-numeric identifiers
    if (isNumA && !isNumB) return -1;
    if (!isNumA && isNumB) return 1;

    const lowerA = partA.toLowerCase();
    const lowerB = partB.toLowerCase();
    if (lowerA < lowerB) return -1;
    if (lowerA > lowerB) return 1;
  }

  return 0;
}

export function compareAppVersion(a: string, b: string): -1 | 0 | 1 | null {
  const parsedA = parseAppVersion(a);
  const parsedB = parseAppVersion(b);
  if (!parsedA || !parsedB) return null;

  if (parsedA.major !== parsedB.major) {
    return parsedA.major < parsedB.major ? -1 : 1;
  }
  if (parsedA.minor !== parsedB.minor) {
    return parsedA.minor < parsedB.minor ? -1 : 1;
  }
  if (parsedA.patch !== parsedB.patch) {
    return parsedA.patch < parsedB.patch ? -1 : 1;
  }

  if (parsedA.prerelease === null && parsedB.prerelease === null) return 0;
  if (parsedA.prerelease === null) return 1;
  if (parsedB.prerelease === null) return -1;

  return comparePrereleaseSegments(parsedA.prerelease, parsedB.prerelease);
}

/**
 * Unidirectional compatibility guard:
 * Newer versions are compatible with older data, while older versions reject newer data.
 */
export function checkDataCompatibility(
  dataSchemaVersion: number,
  dataAppVersion: string | null | undefined,
  currentSchemaVersion: number = CURRENT_DB_SCHEMA_VERSION,
  currentAppVersion: string = APP_VERSION,
): DataCompatibilityResult {
  const normalizedSchema = Number.isFinite(dataSchemaVersion) ? dataSchemaVersion : 0;

  if (normalizedSchema > currentSchemaVersion) {
    const label = dataAppVersion?.trim() || `schema v${normalizedSchema}`;
    return {
      compatible: false,
      reason: `数据版本（${label}，schema v${normalizedSchema}）高于当前程序支持的版本（${currentAppVersion}，schema v${currentSchemaVersion}）。旧版不兼容新版数据。`,
    };
  }

  if (dataAppVersion && dataAppVersion.trim().length > 0) {
    const cmp = compareAppVersion(dataAppVersion, currentAppVersion);
    if (cmp !== null && cmp > 0) {
      return {
        compatible: false,
        reason: `数据由更高版本（${dataAppVersion.trim()}）写入，当前程序版本为 ${currentAppVersion}。旧版不兼容新版数据。`,
      };
    }
  }

  return { compatible: true };
}

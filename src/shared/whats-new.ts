/** What changed in one version, in every language of the app. */
export interface ReleaseNotes {
  version: string;
  date: string;
  en: string[];
  tr: string[];
}

/** The only version that did not yet remember which news the user has seen. */
const FIRST_VERSION = '0.1.0';

/** Positive when `a` is newer than `b`. */
export function compareVersions(a: string, b: string): number {
  const [left, right] = [a, b].map((version) => version.split('-')[0]!.split('.').map(Number));
  for (let index = 0; index < 3; index++) {
    const difference = (left![index] || 0) - (right![index] || 0);
    if (difference) return difference;
  }
  return 0;
}

/** The version the user comes from when there is news to show. Null for a new installation. */
export function updatedFrom(seenVersion: string, usedBefore: boolean, current: string): string | null {
  const from = seenVersion || (usedBefore ? FIRST_VERSION : current);
  return compareVersions(current, from) > 0 ? from : null;
}

/** Newest first. Without `since` it returns everything up to the current version. */
export const notesSince = (notes: ReleaseNotes[], since: string | null, current: string): ReleaseNotes[] =>
  notes
    .filter(({ version }) => compareVersions(version, current) <= 0 && (since === null || compareVersions(version, since) > 0))
    .sort((a, b) => compareVersions(b.version, a.version));

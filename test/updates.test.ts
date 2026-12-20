import { describe, expect, it } from 'vitest';
import { version } from '../package.json';
import notes from '../src/i18n/whats-new.json';
import { type UpdateFeed, Updates } from '../src/main/updates';
import { compareVersions, notesSince, updatedFrom } from '../src/shared/whats-new';

const make = (feed: Partial<UpdateFeed> | null) => {
  const seen: string[] = [];
  const full = feed && { check: async () => '9.0.0', download: async () => undefined, install: () => undefined, ...feed };
  const updates: Updates = new Updates(full, () => true, () => seen.push(`${updates.view.status}:${updates.view.percent}`));
  return { updates, seen };
};
const fail = async () => {
  throw new Error('offline\ndetails');
};

describe('updates', () => {
  it('finds a version, downloads it when asked and installs it', async () => {
    let installed = 0;
    const { updates, seen } = make({
      download: async (onProgress) => [10.2, 10.9, 55].forEach(onProgress),
      install: () => void installed++,
    });
    expect(await updates.check(false)).toMatchObject({ status: 'available', version: '9.0.0' });
    expect(await updates.download()).toBe(true);
    updates.install();
    expect(installed).toBe(1);
    expect(seen).toEqual(['checking:0', 'available:0', 'downloading:0', 'downloading:10', 'downloading:55', 'installing:100']);
  });

  it('says nothing when an automatic check fails, and gives the reason when the user asked', async () => {
    const { updates } = make({ check: fail });
    expect((await updates.check(false)).status).toBe('idle');
    expect(await updates.check(true)).toMatchObject({ status: 'failed', error: 'offline', version: null });
  });

  it('lets the user try a failed download again', async () => {
    let tries = 0;
    const { updates } = make({ download: async () => (tries++ ? undefined : fail()) });
    expect(await updates.download()).toBe(false);
    await updates.check(false);
    expect(await updates.download()).toBe(false);
    expect(updates.view).toMatchObject({ status: 'failed', version: '9.0.0', error: 'offline' });
    expect(await updates.download()).toBe(true);
    updates.postpone();
    expect(updates.view).toMatchObject({ status: 'available', version: '9.0.0' });
  });

  it('knows when there is nothing to do', async () => {
    expect((await make({ check: async () => null }).updates.check(true)).status).toBe('current');
    expect((await make(null).updates.check(true)).status).toBe('unsupported');
  });
});

describe("what's new", () => {
  it('compares versions as numbers', () => {
    expect(compareVersions('0.10.0', '0.9.9')).toBeGreaterThan(0);
    expect(compareVersions('1.0.0', '1.0.0')).toBe(0);
  });

  it('shows news after an update only', () => {
    expect(updatedFrom('', false, '0.2.0')).toBeNull();
    expect(updatedFrom('', true, '0.2.0')).toBe('0.1.0');
    expect(updatedFrom('0.2.0', true, '0.2.0')).toBeNull();
    expect(updatedFrom('0.2.0', true, '0.4.0')).toBe('0.2.0');
  });

  it('includes every version that was skipped, newest first, and none from the future', () => {
    const list = ['0.1.0', '0.2.0', '0.3.0', '0.10.0', '0.11.0'].map((name) => ({ version: name, date: '', en: [], tr: [] }));
    expect(notesSince(list, '0.1.0', '0.10.0').map((entry) => entry.version)).toEqual(['0.10.0', '0.3.0', '0.2.0']);
    expect(notesSince(list, null, '0.2.0').map((entry) => entry.version)).toEqual(['0.2.0', '0.1.0']);
  });

  it('has notes for this version, complete in both languages', () => {
    expect(notes.map((entry) => entry.version)).toContain(version);
    for (const entry of notes) {
      expect(entry.en.length).toBeGreaterThan(0);
      expect(entry.tr).toHaveLength(entry.en.length);
    }
  });
});

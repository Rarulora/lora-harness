import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { translate } from '../src/i18n';
import en from '../src/i18n/en.json';
import tr from '../src/i18n/tr.json';

const placeholders = (text: string) => [...text.matchAll(/\{\w+\}/g)].map(([match]) => match).sort();

describe('translations', () => {
  it('have the same keys and placeholders in every language', () => {
    expect(Object.keys(tr)).toEqual(Object.keys(en));
    for (const [key, text] of Object.entries(en)) expect(placeholders(tr[key as keyof typeof tr]), key).toEqual(placeholders(text));
  });

  it('fill in values', () => {
    expect(translate('en', 'sidebar.showMore', { count: 3 })).toBe('3 more');
    expect(translate('tr', 'sidebar.showMore', { count: 3 })).toBe('3 oturum daha');
  });

  it('are all used', () => {
    const root = join(__dirname, '..', 'src');
    const source = readdirSync(root, { recursive: true, encoding: 'utf8' })
      .filter((name) => name.endsWith('.ts'))
      .map((name) => readFileSync(join(root, name), 'utf8'))
      .join('\n');
    // Keys built from a status or an error code.
    const dynamic = /^(session\.(running|waiting|done)|error\.)/;
    const unused = Object.keys(en).filter((key) => !dynamic.test(key) && !source.includes(`'${key}'`));
    expect(unused).toEqual([]);
  });
});

import { describe, expect, it } from 'vitest';
import { OTHER_KEYS, TABS } from '../../src/ui/shell/tabs';

describe('the keys of the shell', () => {
  it('R opens Research', () => {
    expect(TABS.find((t) => t.key === 'r')).toMatchObject({ id: 'research', label: 'Research' });
  });

  it('no key does two things', () => {
    const keys = [
      ...TABS.map((t) => t.key.toUpperCase()),
      ...OTHER_KEYS.flatMap(([keys]) => keys.split(' ')),
    ];
    expect(new Set(keys).size).toBe(keys.length);
  });
});

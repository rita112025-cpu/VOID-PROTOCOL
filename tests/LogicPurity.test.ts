import { describe, expect, it } from 'vitest';

/**
 * Game logic must stay deterministic: randomness comes only from
 * RandomGenerator, and time only from injected clocks.
 * src/rendering, src/components and src/platform are UI/IO layers and excluded.
 */
const LOGIC_SOURCES = import.meta.glob<string>(
  [
    '/src/core/**/*.ts',
    '/src/world/**/*.ts',
    '/src/combat/**/*.ts',
    '/src/entities/**/*.ts',
    '/src/systems/**/*.ts',
    '/src/data/**/*.ts',
    '!**/*.test.ts',
  ],
  { query: '?raw', import: 'default', eager: true },
);

const LOGIC_DIRS = ['core', 'world', 'combat', 'entities', 'systems', 'data'] as const;

/** Directories planned for later phases. Remove an entry as soon as the directory exists. */
const NOT_YET_CREATED: ReadonlySet<string> = new Set();

const FORBIDDEN: ReadonlyArray<readonly [string, RegExp]> = [
  ['Math.random', /\bMath\.random\b/],
  ['Date.now', /\bDate\.now\b/],
  ['new Date', /\bnew\s+Date\b/],
  ['crypto.getRandomValues', /\bgetRandomValues\b/],
  ['performance.now', /\bperformance\.now\b/],
  ['React / UI-layer import', /from\s+['"](react|react-dom)['"]|from\s+['"][./]+(components|rendering|platform)\//],
];

/** Names of every forbidden construct that appears in `source`. */
function findViolations(source: string): string[] {
  return FORBIDDEN.filter(([, pattern]) => pattern.test(source)).map(([name]) => name);
}

describe('logic layer purity', () => {
  it('scans at least one file in every logic directory that exists', () => {
    const files = Object.keys(LOGIC_SOURCES);
    expect(files.length).toBeGreaterThan(0);
    for (const dir of LOGIC_DIRS) {
      const count = files.filter((file) => file.startsWith(`/src/${dir}/`)).length;
      if (NOT_YET_CREATED.has(dir)) {
        expect(count, `${dir} now has files: remove it from NOT_YET_CREATED`).toBe(0);
      } else {
        expect(count, `no files scanned in src/${dir}`).toBeGreaterThan(0);
      }
    }
  });

  it('detects each forbidden construct (guards against a checker that never fires)', () => {
    expect(findViolations('const r = Math.random();')).toEqual(['Math.random']);
    expect(findViolations('const t = Date.now();')).toEqual(['Date.now']);
    expect(findViolations('const d = new Date();')).toEqual(['new Date']);
    expect(findViolations('crypto.getRandomValues(buf);')).toEqual(['crypto.getRandomValues']);
    expect(findViolations('performance.now()')).toEqual(['performance.now']);
    expect(findViolations("import { useState } from 'react';")).toEqual(['React / UI-layer import']);
    expect(findViolations("import { x } from '../rendering/MapRenderer';")).toEqual(['React / UI-layer import']);
    expect(findViolations('const ok = rng.next();')).toEqual([]);
  });

  it('finds no forbidden constructs in the logic layer', () => {
    const offenders = Object.entries(LOGIC_SOURCES)
      .map(([file, source]) => ({ file, violations: findViolations(source) }))
      .filter((entry) => entry.violations.length > 0);
    expect(offenders).toEqual([]);
  });
});

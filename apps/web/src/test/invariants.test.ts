// @vitest-environment node
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/** M1.5a project invariants: logical CSS only (RTL-first) and identical ar/en locale keys. */

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = path.join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

const isTest = (f: string) =>
  f.includes(`${path.sep}test${path.sep}`) || /\.(test|spec)\.[tj]sx?$/.test(f);
const sources = walk(SRC).filter((f) => /\.(tsx?|css|html)$/.test(f) && !isTest(f));

// Physical-direction Tailwind utilities (optionally negative / with variants such as md:ml-2).
const PHYSICAL =
  /(?<![A-Za-z0-9_])-?(?:ml-|mr-|pl-|pr-|left-|right-|text-left(?![\w-])|text-right(?![\w-])|rounded-l(?![a-z])|rounded-r(?![a-z])|border-l(?![a-z])|border-r(?![a-z]))/g;

describe('logical CSS only', () => {
  it('scans a meaningful number of files', () => {
    expect(sources.length).toBeGreaterThan(40);
  });

  it('no physical-direction Tailwind classes outside tests', () => {
    const hits: string[] = [];
    for (const f of sources) {
      readFileSync(f, 'utf8')
        .split('\n')
        .forEach((line, i) => {
          for (const m of line.matchAll(PHYSICAL))
            hits.push(`${path.relative(SRC, f)}:${i + 1}  "${m[0]}"  ${line.trim().slice(0, 100)}`);
        });
    }
    expect(
      hits,
      `use ms-/me-/ps-/pe-/start-/end-/text-start/text-end/rounded-s/e/border-s/e:\n${hits.join('\n')}`,
    ).toEqual([]);
  });

  it('no physical left/right properties in plain CSS', () => {
    const hits: string[] = [];
    for (const f of sources.filter((x) => x.endsWith('.css'))) {
      readFileSync(f, 'utf8')
        .split('\n')
        .forEach((line, i) => {
          if (
            /^\s*(margin|padding|border)-(left|right)\s*:|^\s*(left|right)\s*:|text-align\s*:\s*(left|right)/.test(
              line,
            )
          )
            hits.push(`${path.relative(SRC, f)}:${i + 1}  ${line.trim()}`);
        });
    }
    expect(hits).toEqual([]);
  });
});

describe('i18n locales', () => {
  const load = (n: string) => JSON.parse(readFileSync(path.join(SRC, 'i18n/locales', n), 'utf8'));
  const flat = (o: unknown, prefix = ''): string[] =>
    o && typeof o === 'object'
      ? Object.entries(o).flatMap(([k, v]) => flat(v, prefix ? `${prefix}.${k}` : k))
      : [prefix];
  const ar = flat(load('ar.json')).sort();
  const en = flat(load('en.json')).sort();

  it('ar.json and en.json have identical key sets', () => {
    expect(
      ar.filter((k) => !en.includes(k)),
      'only in ar',
    ).toEqual([]);
    expect(
      en.filter((k) => !ar.includes(k)),
      'only in en',
    ).toEqual([]);
  });

  it('no empty translations', () => {
    const empty = (o: unknown, prefix = ''): string[] =>
      o && typeof o === 'object'
        ? Object.entries(o).flatMap(([k, v]) => empty(v, prefix ? `${prefix}.${k}` : k))
        : o === ''
          ? [prefix]
          : [];
    expect(empty(load('ar.json'))).toEqual([]);
    expect(empty(load('en.json'))).toEqual([]);
  });
});

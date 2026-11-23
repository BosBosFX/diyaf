import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

const pkgDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = path.resolve(pkgDir, '../..');

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = path.join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : p.endsWith('.ts') || p.endsWith('.tsx') ? [p] : [];
  });
}

/** Every module specifier of import / export-from / require / dynamic import in a source text. */
function specifiers(src: string): string[] {
  const out: string[] = [];
  const re = /(?:\bfrom\s+|\bimport\s*\(\s*|\brequire\s*\(\s*|\bimport\s+)['"]([^'"]+)['"]/g;
  for (let m = re.exec(src); m; m = re.exec(src)) out.push(m[1] ?? '');
  return out;
}

const FORBIDDEN = [
  /^@diyaf\//,
  /^drizzle-orm(\/|$)/,
  /^pg(-|$)/,
  /^fastify(-|$)/,
  /^@fastify\//,
  /apps\//,
  /^(node:)?fs(\/promises)?$/,
  /^node:(child_process|net|http|https)$/,
  /^(child_process|net|http|https)$/,
  /^dexie$/,
  /^react$/,
];

describe('gateway boundary (§21.1.2)', () => {
  it('package.json depends on openai only, with no devDependencies', () => {
    const pkg = JSON.parse(readFileSync(path.join(pkgDir, 'package.json'), 'utf8')) as Record<
      string,
      Record<string, string> | undefined
    >;
    expect(Object.keys(pkg.dependencies ?? {})).toEqual(['openai']);
    expect(pkg.devDependencies).toBeUndefined();
    expect(pkg.dependencies?.openai).toBe('7.62.0');
  });

  it('src imports none of the forbidden modules', () => {
    const files = walk(path.join(pkgDir, 'src'));
    expect(files.length).toBeGreaterThan(5);
    for (const f of files)
      for (const s of specifiers(readFileSync(f, 'utf8')))
        for (const re of FORBIDDEN)
          expect(re.test(s), `${path.relative(pkgDir, f)} imports ${s}`).toBe(false);
  });

  it('types.ts is import-free (the contract stays standalone)', () => {
    expect(specifiers(readFileSync(path.join(pkgDir, 'src/types.ts'), 'utf8'))).toEqual([]);
  });

  it('apps/api/src/db never imports the gateway', () => {
    for (const f of walk(path.join(repoRoot, 'apps/api/src/db')))
      for (const s of specifiers(readFileSync(f, 'utf8')))
        expect(s.startsWith('@diyaf/ai-gateway'), f).toBe(false);
  });

  it('only apps/api/src/ai imports the gateway (no web, no routes)', () => {
    for (const app of ['apps/api/src', 'apps/web/src'])
      for (const f of walk(path.join(repoRoot, app))) {
        if (f.includes(`${path.sep}apps${path.sep}api${path.sep}src${path.sep}ai${path.sep}`))
          continue;
        for (const s of specifiers(readFileSync(f, 'utf8')))
          expect(
            s.startsWith('@diyaf/ai-gateway'),
            `${path.relative(repoRoot, f)} imports ${s}`,
          ).toBe(false);
      }
  });

  it('the host imports the barrel only (no deep imports into the package)', () => {
    for (const f of walk(path.join(repoRoot, 'apps/api/src/ai')))
      for (const s of specifiers(readFileSync(f, 'utf8')))
        if (s.startsWith('@diyaf/ai-gateway')) expect(s, f).toBe('@diyaf/ai-gateway');
  });

  it('ESLint refuses a gateway file importing drizzle-orm, @diyaf/shared or node:fs', async () => {
    const eslint = new ESLint({ cwd: repoRoot });
    const [res] = await eslint.lintText(
      "import { sql } from 'drizzle-orm';\nimport { newId } from '@diyaf/shared';\nimport { readFileSync } from 'node:fs';\nexport const x = [sql, newId, readFileSync];\n",
      { filePath: path.join(pkgDir, 'src/__fixture.ts') },
    );
    const msgs = (res?.messages ?? []).filter((m) => m.ruleId === 'no-restricted-imports');
    expect(msgs.length).toBe(3);
  });

  it('ESLint refuses an api route importing the gateway, and allows apps/api/src/ai', async () => {
    const eslint = new ESLint({ cwd: repoRoot });
    const code =
      "import { createAiGateway } from '@diyaf/ai-gateway';\nexport const x = createAiGateway;\n";
    const [route] = await eslint.lintText(code, {
      filePath: path.join(repoRoot, 'apps/api/src/routes/ai/__fixture.ts'),
    });
    expect((route?.messages ?? []).some((m) => m.ruleId === 'no-restricted-imports')).toBe(true);
    const [host] = await eslint.lintText(code, {
      filePath: path.join(repoRoot, 'apps/api/src/ai/__fixture.ts'),
    });
    expect((host?.messages ?? []).some((m) => m.ruleId === 'no-restricted-imports')).toBe(false);
  });
});

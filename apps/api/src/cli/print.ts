import type { Env } from '../env';
import type { SeedResult } from '../seed';

/** Prints the seed summary and credentials. In production the passwords come from env and are never printed. */
export function printSeedResult(res: SeedResult, env: Env): void {
  console.log(
    res.created.length
      ? `Created: ${res.created.join(', ')}`
      : 'Nothing to create (already seeded)',
  );
  const hide = env.NODE_ENV === 'production';
  console.log('\nDemo credentials');
  console.log('----------------');
  for (const c of res.credentials) {
    const parts = [
      c.email && `email: ${c.email}`,
      c.password && `password: ${hide ? '(from SEED_*_PASSWORD env)' : c.password}`,
      c.pin && `PIN: ${c.pin}`,
    ];
    console.log(`${c.role.padEnd(8)} ${c.name.padEnd(16)} ${parts.filter(Boolean).join('  ')}`);
  }
}

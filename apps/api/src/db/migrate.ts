import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { createDb } from './client';

function migrationsFolder(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  // src/db -> ../../drizzle ; dist (tsup bundle) -> ../drizzle
  const candidates = [
    process.env.MIGRATIONS_DIR,
    join(here, '../../drizzle'),
    join(here, '../drizzle'),
  ];
  const found = candidates.find(
    (c): c is string => !!c && existsSync(join(c, 'meta/_journal.json')),
  );
  if (!found) throw new Error('migrations folder not found');
  return found;
}

export async function runMigrations(databaseUrl: string): Promise<void> {
  const { db, pool } = createDb(databaseUrl);
  try {
    await migrate(db, { migrationsFolder: migrationsFolder() });
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const url = process.env.DATABASE_URL ?? 'postgres://diyaf:diyaf@localhost:5432/diyaf';
  runMigrations(url)
    .then(() => console.log('migrations applied'))
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}

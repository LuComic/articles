import { readdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { closeDb, getSql } from './client.js';

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

export async function runMigrations(): Promise<string[]> {
	const sql = getSql();

	await sql`
		CREATE TABLE IF NOT EXISTS schema_migrations (
			version TEXT PRIMARY KEY,
			applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
		)
	`;

	const appliedRows = await sql<{ version: string }[]>`
		SELECT version FROM schema_migrations
	`;
	const applied = new Set(appliedRows.map((row) => row.version));

	const files = (await readdir(MIGRATIONS_DIR))
		.filter((file) => file.endsWith('.sql'))
		.sort();

	const newlyApplied: string[] = [];

	for (const file of files) {
		if (applied.has(file)) continue;

		const content = await readFile(join(MIGRATIONS_DIR, file), 'utf8');
		await sql.begin(async (tx) => {
			await tx.unsafe(content);
			await tx.unsafe(
				'INSERT INTO schema_migrations (version) VALUES ($1) ON CONFLICT (version) DO NOTHING',
				[file]
			);
		});
		newlyApplied.push(file);
		console.log(`[db:migrate] applied ${file}`);
	}

	if (newlyApplied.length === 0) {
		console.log('[db:migrate] database is up to date');
	}

	return newlyApplied;
}

const isDirectRun =
	typeof process !== 'undefined' &&
	process.argv[1] &&
	(process.argv[1].endsWith('/migrate.ts') || process.argv[1].endsWith('/migrate.js'));

if (isDirectRun) {
	runMigrations()
		.then(() => closeDb())
		.catch(async (err) => {
			console.error('[db:migrate] failed:', err);
			await closeDb();
			process.exit(1);
		});
}

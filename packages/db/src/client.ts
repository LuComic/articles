import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';

export type SqlClient = postgres.Sql;

let cachedSql: SqlClient | null = null;
let rootEnvLoaded = false;

function loadRootEnvIfNeeded(): void {
	if (rootEnvLoaded || process.env.DATABASE_URL) return;
	rootEnvLoaded = true;

	const rootEnvPath = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '.env');
	if (!existsSync(rootEnvPath)) return;

	try {
		const content = readFileSync(rootEnvPath, 'utf8');
		for (const rawLine of content.split(/\r?\n/)) {
			const line = rawLine.trim();
			if (!line || line.startsWith('#')) continue;
			const eqIdx = line.indexOf('=');
			if (eqIdx <= 0) continue;
			const key = line.slice(0, eqIdx).trim();
			let value = line.slice(eqIdx + 1).trim();
			if (
				(value.startsWith('"') && value.endsWith('"')) ||
				(value.startsWith("'") && value.endsWith("'"))
			) {
				value = value.slice(1, -1);
			}
			if (key && process.env[key] === undefined) {
				process.env[key] = value;
			}
		}
	} catch {
		// Ignore unreadable .env; caller will see missing DATABASE_URL if needed.
	}
}

export function getDatabaseUrl(): string | null {
	loadRootEnvIfNeeded();
	const value = process.env.DATABASE_URL?.trim();
	return value ? value : null;
}

export function isDatabaseConfigured(): boolean {
	return getDatabaseUrl() !== null;
}

export function getSql(): SqlClient {
	if (cachedSql) return cachedSql;

	const url = getDatabaseUrl();
	if (!url) {
		throw new Error(
			'DATABASE_URL is not set. Configure PostgreSQL (pgvector) and set DATABASE_URL in your environment.'
		);
	}

	const maxConnections = Number(process.env.DATABASE_POOL_MAX ?? '10');
	const isPooled = url.includes('-pooler.');

	cachedSql = postgres(url, {
		max: Number.isFinite(maxConnections) && maxConnections > 0 ? maxConnections : 10,
		idle_timeout: 20,
		connect_timeout: 10,
		// Disable prepared statements when using PgBouncer / Neon pooled endpoints
		prepare: !isPooled
	});

	return cachedSql;
}

export async function checkDbHealth(): Promise<{ ok: boolean; error?: string }> {
	if (!isDatabaseConfigured()) {
		return { ok: false, error: 'DATABASE_URL is not configured' };
	}

	try {
		const sql = getSql();
		await sql`SELECT 1`;
		return { ok: true };
	} catch (err) {
		return {
			ok: false,
			error: err instanceof Error ? err.message : String(err)
		};
	}
}

export async function closeDb(): Promise<void> {
	if (!cachedSql) return;
	const instance = cachedSql;
	cachedSql = null;
	await instance.end({ timeout: 5 });
}

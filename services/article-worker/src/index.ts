import { setTimeout as sleep } from 'node:timers/promises';
import { closeDb, failStaleCrawlRuns, loadRootEnv, runMigrations } from '@news/db';
import { runEnrichBatch } from './enrichBatch.js';
import { runExtractBatch } from './extractBatch.js';
import { syncPipelineOutputs } from './syncPipeline.js';

loadRootEnv();

const command = process.argv[2] ?? 'loop';
const shutdown = new AbortController();
const { signal } = shutdown;

async function recoverRuns() {
	const count = await failStaleCrawlRuns();
	if (count) console.warn(`[worker] closed ${count} stale crawl runs`);
}

async function cycle(once: boolean) {
	await recoverRuns();
	if (signal.aborted) return;
	await syncPipelineOutputs();
	for (let i = 0; !signal.aborted && (once || i < 5); i++) {
		const result = await runExtractBatch();
		if (!result.claimed) break;
	}
	const limit = Number(process.env.ENRICH_MAX_BATCHES_PER_CYCLE ?? 5);
	if (!once && (!Number.isSafeInteger(limit) || limit < 1)) {
		throw new RangeError('ENRICH_MAX_BATCHES_PER_CYCLE must be a positive integer');
	}
	for (let i = 0; !signal.aborted && (once || i < limit); i++) {
		const result = await runEnrichBatch({ signal });
		if (result.skipped || !result.processed || result.authError || !result.succeeded) break;
	}
}

async function main(): Promise<void> {
	for (const name of ['SIGINT', 'SIGTERM'] as const) {
		process.on(name, () => {
			console.log(`[worker] received ${name}, finishing active work`);
			shutdown.abort();
		});
	}
	try {
		if (command === 'loop' || command === 'once') {
			if (process.env.AUTO_MIGRATE !== 'false') await runMigrations();
			if (signal.aborted) return;
			if (command === 'once') return await cycle(true);
			const intervalMs = Number(process.env.EXTRACT_INTERVAL_MS ?? 300000);
			console.log(`[worker] starting loop (interval=${intervalMs}ms)`);
			while (!signal.aborted) {
				try {
					await cycle(false);
				} catch (err) {
					console.error('[worker] cycle error:', err);
				}
				await sleep(intervalMs, undefined, { signal }).catch((err) => {
					if (!signal.aborted) throw err;
				});
			}
		} else if (['sync', 'extract', 'enrich'].includes(command)) {
			await recoverRuns();
			if (signal.aborted) return;
			if (command === 'sync') await syncPipelineOutputs();
			if (command === 'extract') await runExtractBatch();
			if (command === 'enrich') await runEnrichBatch({ signal });
		} else {
			console.error(
				`Unknown worker command: ${command}. Expected: sync | extract | enrich | once | loop`
			);
			process.exitCode = 1;
		}
	} finally {
		await closeDb();
	}
}

main().catch((err) => {
	console.error('[worker] fatal error:', err);
	process.exitCode = 1;
});

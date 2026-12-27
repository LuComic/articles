import { closeDb, loadRootEnv, runMigrations } from '@news/db';
import { runEnrichBatch } from './enrichBatch.js';
import { runExtractBatch } from './extractBatch.js';
import { syncPipelineOutputs } from './syncPipeline.js';

loadRootEnv();

const command = process.argv[2] ?? 'loop';
let stopping = false;

function registerShutdownHandlers(): void {
	const shutdown = (signal: string) => {
		console.log(`[worker] received ${signal}, shutting down after current step...`);
		stopping = true;
	};
	process.on('SIGINT', () => shutdown('SIGINT'));
	process.on('SIGTERM', () => shutdown('SIGTERM'));
}

function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => {
		const timer = setTimeout(resolve, ms);
		const check = setInterval(() => {
			if (stopping) {
				clearTimeout(timer);
				clearInterval(check);
				resolve();
			}
		}, 500);
		timer.unref?.();
	});
}

async function runLoop(): Promise<void> {
	const intervalMs = Number(process.env.EXTRACT_INTERVAL_MS ?? String(5 * 60 * 1000));
	const autoMigrate = process.env.AUTO_MIGRATE !== 'false';

	if (autoMigrate) {
		await runMigrations();
	}

	console.log(`[worker] starting loop (interval=${intervalMs}ms)`);

	while (!stopping) {
		try {
			await syncPipelineOutputs();
			// Drain up to 5 batches per cycle so a fresh queue catches up quickly
			for (let i = 0; i < 5 && !stopping; i += 1) {
				const result = await runExtractBatch();
				if (result.claimed === 0) break;
			}
			if (!stopping) {
				await runEnrichBatch({ shouldStop: () => stopping });
			}
		} catch (err) {
			console.error('[worker] cycle error:', err);
		}

		if (!stopping) {
			await sleep(intervalMs);
		}
	}
}

async function runOnce(): Promise<void> {
	const autoMigrate = process.env.AUTO_MIGRATE !== 'false';
	if (autoMigrate) {
		await runMigrations();
	}

	await syncPipelineOutputs();

	while (!stopping) {
		const result = await runExtractBatch();
		if (result.claimed === 0) break;
	}

	while (!stopping) {
		const result = await runEnrichBatch({ shouldStop: () => stopping });
		if (result.skipped || result.processed === 0) break;
	}
}

async function main(): Promise<void> {
	registerShutdownHandlers();

	try {
		if (command === 'sync') {
			await syncPipelineOutputs();
		} else if (command === 'extract') {
			await runExtractBatch();
		} else if (command === 'enrich') {
			await runEnrichBatch({ shouldStop: () => stopping });
		} else if (command === 'once') {
			await runOnce();
		} else if (command === 'loop') {
			await runLoop();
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
	process.exit(1);
});

import { runQuery } from "./bigquery.ts";
import type { DistributeMessage, DistributorEnv } from "./env.ts";
import { CHUNK_SIZE } from "./env.ts";
import { finalizeIfComplete } from "./finalize.ts";
import { fetchGoogleAccessToken } from "./google.ts";
import { doneChunks, martTable, readState } from "./state.ts";

const SEND_BATCH = 100;

async function enqueue(env: DistributorEnv, version: string, chunks: number[]): Promise<void> {
	for (let i = 0; i < chunks.length; i += SEND_BATCH) {
		const body: MessageSendRequest<DistributeMessage>[] = chunks.slice(i, i + SEND_BATCH).map((chunk) => ({ body: { version, chunk } }));
		await env.QUEUE_DISTRIBUTE.sendBatch(body);
	}
}

async function martVersion(env: DistributorEnv): Promise<{ version: string; count: number } | null> {
	const token = await fetchGoogleAccessToken(env.GCP_SERVICE_ACCOUNT_KEY);
	const rows = await runQuery(
		token,
		env.BQ_PROJECT_ID,
		env.BQ_LOCATION,
		`SELECT TO_JSON_STRING(STRUCT(mart_version, COUNT(*) AS n)) FROM ${martTable(env)} GROUP BY mart_version`,
	);
	if (rows.length === 0) return null;
	if (rows.length > 1) throw new Error(`mart has ${rows.length} mart_versions; expected exactly one`);
	const row = JSON.parse(rows[0] as string) as { mart_version: string; n: number | string };
	return { version: row.mart_version, count: Number(row.n) };
}

export async function runDistributeCron(env: DistributorEnv, now: Date = new Date()): Promise<void> {
	const mart = await martVersion(env);
	if (!mart || mart.count === 0) {
		console.warn("mart is empty; nothing to distribute");
		return;
	}
	const { version, count } = mart;
	const state = await readState(env.DB);

	if (state.current === version) {
		if (state.pending) {
			await env.DB.prepare("DELETE FROM meta WHERE key LIKE 'pending_%'").run();
		}
		return;
	}

	if (state.pending?.version === version) {
		const done = new Set(await doneChunks(env.DB, version));
		const missing = Array.from({ length: state.pending.chunks }, (_, i) => i).filter((i) => !done.has(i));
		if (missing.length === 0) await finalizeIfComplete(env, version, now);
		else await enqueue(env, version, missing);
		return;
	}

	const chunks = Math.ceil(count / CHUNK_SIZE);
	const put = (key: string, value: string) => env.DB.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES (?1, ?2)").bind(key, value);
	await env.DB.batch([
		put("pending_version", version),
		put("pending_chunks", String(chunks)),
		put("pending_count", String(count)),
		put("pending_started_at", now.toISOString()),
		env.DB.prepare("DELETE FROM sync_chunks WHERE version != ?1").bind(version),
	]);
	await enqueue(env, version, Array.from({ length: chunks }, (_, i) => i));
}

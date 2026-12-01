import { insertRows } from "./bigquery.ts";
import type { InsertRow } from "./bigquery.ts";
import type { CollectorEnv } from "./env.ts";
import { fetchGoogleAccessToken } from "./google.ts";
import type { RunRow, ShardResultRow, StoreSnapshotRow } from "./schema.ts";

export const INSERT_CHUNK = 500;

export type Sink = {
	token: string;
	snapshots(rows: StoreSnapshotRow[]): Promise<void>;
	runs(rows: RunRow[]): Promise<void>;
	shardResults(rows: ShardResultRow[]): Promise<void>;
};

export async function openSink(env: CollectorEnv): Promise<Sink> {
	const token = await fetchGoogleAccessToken(env.GCP_SERVICE_ACCOUNT_KEY);
	const write = async <T extends Record<string, unknown>>(dataset: string, table: string, rows: T[], insertId: (r: T) => string) => {
		for (let i = 0; i < rows.length; i += INSERT_CHUNK) {
			const chunk: InsertRow[] = rows.slice(i, i + INSERT_CHUNK).map((r) => ({ insertId: insertId(r), json: r }));
			await insertRows(token, env.BQ_PROJECT_ID, dataset, table, chunk);
		}
	};
	return {
		token,
		snapshots: (rows) =>
			write(env.BQ_RAW_DATASET, "store_snapshots", rows, (r) => `${r.run_id}:${r.chain}:${r.shard_key}:${r.store_id}`),
		runs: (rows) => write(env.BQ_OPS_DATASET, "runs", rows, (r) => `${r.run_id}:${r.chain}:${r.expected_shards}`),
		shardResults: (rows) =>
			write(env.BQ_OPS_DATASET, "shard_results", rows, (r) => `${r.run_id}:${r.chain}:${r.shard_key}:${r.status}:${r.finished_at}`),
	};
}

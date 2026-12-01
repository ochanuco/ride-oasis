import type { DistributorEnv } from "./env.ts";

export type Pending = { version: string; chunks: number; count: number; startedAt: string };
export type SyncState = { current: string | null; pending: Pending | null };

export async function readState(db: D1Database): Promise<SyncState> {
	const { results } = await db.prepare("SELECT key, value FROM meta").all<{ key: string; value: string | null }>();
	const m = new Map(results.map((r) => [r.key, r.value]));
	const version = m.get("pending_version");
	const pending: Pending | null = version
		? {
				version,
				chunks: Number(m.get("pending_chunks")),
				count: Number(m.get("pending_count")),
				startedAt: m.get("pending_started_at") ?? "",
			}
		: null;
	return { current: m.get("current_version") || null, pending };
}

export async function doneChunks(db: D1Database, version: string): Promise<number[]> {
	const { results } = await db.prepare("SELECT chunk FROM sync_chunks WHERE version = ?1 ORDER BY chunk").bind(version).all<{ chunk: number }>();
	return results.map((r) => r.chunk);
}

export function martTable(env: Pick<DistributorEnv, "BQ_PROJECT_ID" | "BQ_MART_DATASET">, table = "supply_points"): string {
	return `\`${env.BQ_PROJECT_ID}.${env.BQ_MART_DATASET}.${table}\``;
}

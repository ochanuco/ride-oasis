import { runQuery } from "./bigquery.ts";
import type { CollectorEnv } from "./env.ts";
import { pushGatus } from "./gatus.ts";
import type { ShardResultRow } from "./schema.ts";
import type { Sink } from "./sink.ts";

export const DEADLINE_MS = 20 * 60 * 60 * 1000;
const REPORTED_TTL_SECONDS = 7 * 24 * 60 * 60;

export type RunInfo = { run_id: string; chain: string; started_at: string; expected_shards: number };
export type ShardStatusRow = Pick<ShardResultRow, "run_id" | "chain" | "shard_key" | "status" | "finished_at">;

export type RunSummary = {
	run_id: string;
	chain: string;
	started_at: string;
	expected: number;
	succeeded: number;
	halted: number;
	failed: number;
	// 結果の行がまだない shard の数
	missing: number;
	resolved: boolean;
	complete: boolean;
};

export const reportedKey = (runId: string, chain: string): string => `reported:${runId}:${chain}`;
export const gatusKey = (chain: string): string => `ride-oasis_collect-${chain}`;

// 同じ shard_key の行が複数あるときは finished_at が最新の行を使う
export function summarizeRuns(runs: RunInfo[], results: ShardStatusRow[], now: Date): RunSummary[] {
	const latest = new Map<string, ShardStatusRow>();
	for (const r of results) {
		const key = `${r.run_id}\u0000${r.chain}\u0000${r.shard_key}`;
		const cur = latest.get(key);
		if (!cur || Date.parse(r.finished_at) >= Date.parse(cur.finished_at)) latest.set(key, r);
	}
	// 行を追記して expected_shards を変えるチェーン向けに、組ごとに最新の started_at と最後の行の値を使う
	const runByKey = new Map<string, RunInfo>();
	for (const r of runs) runByKey.set(`${r.run_id}\u0000${r.chain}`, r);

	return [...runByKey.values()].map((run) => {
		const prefix = `${run.run_id}\u0000${run.chain}\u0000`;
		const counts = { succeeded: 0, halted: 0, failed: 0 };
		for (const [k, v] of latest) if (k.startsWith(prefix)) counts[v.status]++;
		const resolvedCount = counts.succeeded + counts.halted + counts.failed;
		const expired = now.getTime() - Date.parse(run.started_at) > DEADLINE_MS;
		return {
			run_id: run.run_id,
			chain: run.chain,
			started_at: run.started_at,
			expected: run.expected_shards,
			...counts,
			missing: Math.max(0, run.expected_shards - resolvedCount),
			resolved: resolvedCount >= run.expected_shards || expired,
			complete: counts.succeeded >= run.expected_shards,
		};
	});
}

export function describe(s: RunSummary): string {
	return `succeeded ${s.succeeded}/${s.expected}, halted ${s.halted}, failed ${s.failed}, missing ${s.missing}`;
}

async function queryRows<T>(sink: Sink, env: CollectorEnv, sql: string): Promise<T[]> {
	const lines = await runQuery(sink.token, env.BQ_PROJECT_ID, env.BQ_LOCATION, sql);
	return lines.map((l) => JSON.parse(l) as T);
}

export async function closeRuns(env: CollectorEnv, sink: Sink, now: Date): Promise<RunSummary[]> {
	const ops = `\`${env.BQ_PROJECT_ID}.${env.BQ_OPS_DATASET}\``;
	const runs = await queryRows<RunInfo>(
		sink,
		env,
		`SELECT TO_JSON_STRING(t) FROM (SELECT run_id, chain, FORMAT_TIMESTAMP('%FT%TZ', started_at) AS started_at, expected_shards FROM ${ops}.runs WHERE started_at > TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 48 HOUR) ORDER BY started_at, expected_shards) t`,
	);
	if (runs.length === 0) return [];
	const results = await queryRows<ShardStatusRow>(
		sink,
		env,
		`SELECT TO_JSON_STRING(t) FROM (SELECT run_id, chain, shard_key, status, FORMAT_TIMESTAMP('%FT%TZ', finished_at) AS finished_at FROM ${ops}.shard_results WHERE finished_at > TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 72 HOUR)) t`,
	);

	const reported: RunSummary[] = [];
	for (const s of summarizeRuns(runs, results, now)) {
		if (!s.resolved) continue;
		if (await env.HALT.get(reportedKey(s.run_id, s.chain))) continue;
		await pushGatus(
			env.GATUS_URL,
			gatusKey(s.chain),
			env.GATUS_TOKEN,
			{ clientId: env.CF_ACCESS_CLIENT_ID, clientSecret: env.CF_ACCESS_CLIENT_SECRET },
			{ success: s.complete, error: s.complete ? undefined : describe(s), durationMs: now.getTime() - Date.parse(s.started_at) },
		);
		await env.HALT.put(reportedKey(s.run_id, s.chain), describe(s), { expirationTtl: REPORTED_TTL_SECONDS });
		console.log(`reported ${s.chain} ${s.run_id}: ${s.complete ? "success" : "failure"} (${describe(s)})`);
		reported.push(s);
	}
	return reported;
}

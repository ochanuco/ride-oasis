import { ENABLED_CHAINS } from "./chains/index.ts";
import type { ShardMessage } from "./chains/types.ts";
import type { CollectorEnv } from "./env.ts";
import type { RunRow } from "./schema.ts";
import type { Sink } from "./sink.ts";

const SEND_BATCH_MAX = 100;

export function newRunId(now: Date): string {
	return now.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
}

// runs の行を先に書く。shard が先に流れても、締めの cron が expected_shards を読めるようにするため
export async function planRun(env: CollectorEnv, sink: Sink, now: Date): Promise<string> {
	const runId = newRunId(now);
	for (const chain of ENABLED_CHAINS) {
		const shards = chain.planShards();
		await sink.runs([{ run_id: runId, chain: chain.chain, started_at: now.toISOString(), expected_shards: shards.length }]);
		const messages = shards.map((shard_key) => ({ body: { run_id: runId, chain: chain.chain, shard_key } satisfies ShardMessage }));
		for (let i = 0; i < messages.length; i += SEND_BATCH_MAX) {
			await env[chain.queueBinding].sendBatch(messages.slice(i, i + SEND_BATCH_MAX));
		}
	}
	return runId;
}

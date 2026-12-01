import { chainByName, DLQ_NAME } from "./chains/index.ts";
import type { ShardMessage } from "./chains/types.ts";
import type { CollectorEnv } from "./env.ts";
import { createPoliteFetch, HaltError } from "./polite.ts";
import type { ShardResultRow, ShardStatus } from "./schema.ts";
import type { Sink } from "./sink.ts";

export const HALT_TTL_SECONDS = 2 * 24 * 60 * 60;
const RETRY_DELAY_SECONDS = 60;

export const haltKey = (runId: string, chain: string): string => `halt:${runId}:${chain}`;

function result(msg: ShardMessage, status: ShardStatus, startedAt: Date, extra: Partial<ShardResultRow> = {}): ShardResultRow {
	return {
		run_id: msg.run_id,
		chain: msg.chain,
		shard_key: msg.shard_key,
		status,
		item_count: null,
		http_status: null,
		error: null,
		started_at: startedAt.toISOString(),
		finished_at: new Date().toISOString(),
		...extra,
	};
}

export async function handleShard(env: CollectorEnv, sink: Sink, message: Message<ShardMessage>): Promise<void> {
	const msg = message.body;
	const startedAt = new Date();
	const chain = chainByName(msg.chain);
	if (!chain) {
		await sink.shardResults([result(msg, "failed", startedAt, { error: `unknown chain: ${msg.chain}` })]);
		message.ack();
		return;
	}
	if (await env.HALT.get(haltKey(msg.run_id, msg.chain))) {
		await sink.shardResults([result(msg, "halted", startedAt)]);
		message.ack();
		return;
	}
	try {
		const { stores } = await chain.fetchShard(msg.shard_key, { fetch: createPoliteFetch() });
		const fetchedAt = new Date().toISOString();
		await sink.snapshots(
			stores.map((s) => ({
				run_id: msg.run_id,
				chain: msg.chain,
				shard_key: msg.shard_key,
				store_id: s.store_id,
				fetched_at: fetchedAt,
				source_url: s.source_url,
				payload_json: JSON.stringify(s.payload),
			})),
		);
		await sink.shardResults([result(msg, "succeeded", startedAt, { item_count: stores.length, http_status: 200 })]);
		message.ack();
	} catch (e) {
		if (e instanceof HaltError) {
			await env.HALT.put(haltKey(msg.run_id, msg.chain), String(e.status), { expirationTtl: HALT_TTL_SECONDS });
			await sink.shardResults([result(msg, "halted", startedAt, { http_status: e.status, error: e.message })]);
			message.ack();
			return;
		}
		console.error(`shard failed ${msg.chain}/${msg.shard_key}: ${e instanceof Error ? e.message : String(e)}`);
		message.retry({ delaySeconds: RETRY_DELAY_SECONDS });
	}
}

export async function handleDlq(sink: Sink, message: Message<ShardMessage>): Promise<void> {
	const now = new Date();
	await sink.shardResults([result(message.body, "failed", now, { error: "retries exhausted (moved to DLQ)" })]);
	message.ack();
}

export async function handleQueueBatch(batch: MessageBatch<ShardMessage>, env: CollectorEnv, openSink: (env: CollectorEnv) => Promise<Sink>): Promise<void> {
	const sink = await openSink(env);
	for (const message of batch.messages) {
		if (batch.queue === DLQ_NAME) await handleDlq(sink, message);
		else await handleShard(env, sink, message);
	}
}

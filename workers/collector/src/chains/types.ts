import type { PoliteFetch } from "../polite.ts";

export type ShardKey = string;

export type StoreRecord = { store_id: string; source_url: string; payload: unknown };

export type ShardContext = { fetch: PoliteFetch };

export type QueueBinding =
	| "QUEUE_DAILY_YAMAZAKI"
	| "QUEUE_LAWSON"
	| "QUEUE_SEVEN_ELEVEN"
	| "QUEUE_FAMILYMART"
	| "QUEUE_MINISTOP"
	| "QUEUE_SUKIYA"
	| "QUEUE_NAKAU"
	| "QUEUE_MICHI_NO_EKI";

export type ChainModule = {
	chain: string;
	queueBinding: QueueBinding;
	planShards(): ShardKey[];
	fetchShard(shardKey: ShardKey, ctx: ShardContext): Promise<{ stores: StoreRecord[] }>;
};

export type ShardMessage = { run_id: string; chain: string; shard_key: ShardKey };

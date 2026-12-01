import type { ShardMessage } from "./chains/types.ts";

export type CollectorEnv = {
	BQ_PROJECT_ID: string;
	BQ_LOCATION: string;
	BQ_RAW_DATASET: string;
	BQ_OPS_DATASET: string;
	GATUS_URL: string;
	GCP_SERVICE_ACCOUNT_KEY: string;
	GATUS_TOKEN: string;
	CF_ACCESS_CLIENT_ID: string;
	CF_ACCESS_CLIENT_SECRET: string;
	HALT: KVNamespace;
	QUEUE_DAILY_YAMAZAKI: Queue<ShardMessage>;
	QUEUE_LAWSON: Queue<ShardMessage>;
	QUEUE_SEVEN_ELEVEN: Queue<ShardMessage>;
	QUEUE_FAMILYMART: Queue<ShardMessage>;
	QUEUE_MINISTOP: Queue<ShardMessage>;
	QUEUE_SUKIYA: Queue<ShardMessage>;
	QUEUE_NAKAU: Queue<ShardMessage>;
	QUEUE_MICHI_NO_EKI: Queue<ShardMessage>;
};

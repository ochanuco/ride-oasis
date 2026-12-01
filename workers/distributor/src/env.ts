export type DistributeMessage = { version: string; chunk: number };

export type DistributorEnv = {
	BQ_PROJECT_ID: string;
	BQ_LOCATION: string;
	BQ_MART_DATASET: string;
	GATUS_URL: string;
	GCP_SERVICE_ACCOUNT_KEY: string;
	GATUS_TOKEN: string;
	CF_ACCESS_CLIENT_ID: string;
	CF_ACCESS_CLIENT_SECRET: string;
	DB: D1Database;
	QUEUE_DISTRIBUTE: Queue<DistributeMessage>;
};

export const DLQ_NAME = "ride-oasis-distribute-dlq";
export const GATUS_KEY = "ride-oasis_distribute";
export const CHUNK_SIZE = 1000;

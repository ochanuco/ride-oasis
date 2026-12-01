// BigQuery の列定義。infra（tofu）はこれと同じ内容の schemas/*.json を参照する。
export type BqColumn = { name: string; type: "STRING" | "INT64" | "TIMESTAMP" | "JSON"; mode: "REQUIRED" | "NULLABLE"; description: string };

export const STORE_SNAPSHOTS_COLUMNS: BqColumn[] = [
	{ name: "run_id", type: "STRING", mode: "REQUIRED", description: "週1回の run を識別する" },
	{ name: "chain", type: "STRING", mode: "REQUIRED", description: "チェーンを識別する" },
	{ name: "shard_key", type: "STRING", mode: "REQUIRED", description: "店舗を取得した shard を示す" },
	{ name: "store_id", type: "STRING", mode: "REQUIRED", description: "取得元が店舗に付けている ID" },
	{ name: "fetched_at", type: "TIMESTAMP", mode: "REQUIRED", description: "店舗を取得した時刻（取得日で partition）" },
	{ name: "source_url", type: "STRING", mode: "REQUIRED", description: "取得した URL" },
	{ name: "payload_json", type: "JSON", mode: "REQUIRED", description: "取得元が返した1店舗分のデータ" },
];

export const RUNS_COLUMNS: BqColumn[] = [
	{ name: "run_id", type: "STRING", mode: "REQUIRED", description: "週1回の run を識別する" },
	{ name: "chain", type: "STRING", mode: "REQUIRED", description: "チェーンを識別する" },
	{ name: "started_at", type: "TIMESTAMP", mode: "REQUIRED", description: "run を始めた時刻" },
	{ name: "expected_shards", type: "INT64", mode: "REQUIRED", description: "この run のこのチェーンで処理する shard の数" },
];

export const SHARD_RESULTS_COLUMNS: BqColumn[] = [
	{ name: "run_id", type: "STRING", mode: "REQUIRED", description: "週1回の run を識別する" },
	{ name: "chain", type: "STRING", mode: "REQUIRED", description: "チェーンを識別する" },
	{ name: "shard_key", type: "STRING", mode: "REQUIRED", description: "処理した shard を識別する" },
	{ name: "status", type: "STRING", mode: "REQUIRED", description: "succeeded / failed / halted" },
	{ name: "item_count", type: "INT64", mode: "NULLABLE", description: "raw に書いた店舗の数" },
	{ name: "http_status", type: "INT64", mode: "NULLABLE", description: "取得元が最後に返した HTTP ステータス" },
	{ name: "error", type: "STRING", mode: "NULLABLE", description: "失敗したときのエラーの内容" },
	{ name: "started_at", type: "TIMESTAMP", mode: "REQUIRED", description: "shard の処理を始めた時刻" },
	{ name: "finished_at", type: "TIMESTAMP", mode: "REQUIRED", description: "shard の処理を終えた時刻" },
];

export type ShardStatus = "succeeded" | "failed" | "halted";

export type StoreSnapshotRow = {
	run_id: string;
	chain: string;
	shard_key: string;
	store_id: string;
	fetched_at: string;
	source_url: string;
	payload_json: string;
};
export type RunRow = { run_id: string; chain: string; started_at: string; expected_shards: number };
export type ShardResultRow = {
	run_id: string;
	chain: string;
	shard_key: string;
	status: ShardStatus;
	item_count: number | null;
	http_status: number | null;
	error: string | null;
	started_at: string;
	finished_at: string;
};

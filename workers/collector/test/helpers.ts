import { vi } from "vitest";
import type { ShardMessage } from "../src/chains/types.ts";
import type { CollectorEnv } from "../src/env.ts";
import type { RunRow, ShardResultRow, StoreSnapshotRow } from "../src/schema.ts";
import type { Sink } from "../src/sink.ts";

export function fakeKv(initial: Record<string, string> = {}) {
	const store = new Map(Object.entries(initial));
	const puts: { key: string; value: string; opts?: { expirationTtl?: number } }[] = [];
	return {
		store,
		puts,
		get: vi.fn(async (k: string) => store.get(k) ?? null),
		put: vi.fn(async (k: string, v: string, opts?: { expirationTtl?: number }) => {
			store.set(k, v);
			puts.push({ key: k, value: v, opts });
		}),
	};
}

export function fakeSink() {
	const snapshots: StoreSnapshotRow[] = [];
	const runs: RunRow[] = [];
	const results: ShardResultRow[] = [];
	const sink: Sink = {
		token: "tok",
		snapshots: async (r) => void snapshots.push(...r),
		runs: async (r) => void runs.push(...r),
		shardResults: async (r) => void results.push(...r),
	};
	return { sink, snapshots, runs, results };
}

export function fakeEnv(kv = fakeKv()) {
	const sendBatch = vi.fn(async () => {});
	const sendBatchLawson = vi.fn(async () => {});
	const sendBatchSeven = vi.fn(async () => {});
	const env = {
		BQ_PROJECT_ID: "p",
		BQ_LOCATION: "l",
		BQ_RAW_DATASET: "stores_raw",
		BQ_OPS_DATASET: "stores_ops",
		GATUS_URL: "https://status.example",
		GCP_SERVICE_ACCOUNT_KEY: "{}",
		GATUS_TOKEN: "gt",
		CF_ACCESS_CLIENT_ID: "cid",
		CF_ACCESS_CLIENT_SECRET: "cs",
		HALT: kv,
		QUEUE_DAILY_YAMAZAKI: { sendBatch },
		QUEUE_LAWSON: { sendBatch: sendBatchLawson },
		QUEUE_SEVEN_ELEVEN: { sendBatch: sendBatchSeven },
	} as unknown as CollectorEnv;
	return { env, kv, sendBatch, sendBatchLawson, sendBatchSeven };
}

export function fakeMessage(body: ShardMessage) {
	return { body, ack: vi.fn(), retry: vi.fn() } as unknown as Message<ShardMessage> & { ack: ReturnType<typeof vi.fn>; retry: ReturnType<typeof vi.fn> };
}

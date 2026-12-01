import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { vi } from "vitest";
import type { DistributeMessage, DistributorEnv } from "../src/env.ts";

type Bound = { sql: string; params: unknown[] };

// 本物の SQLite（node:sqlite）に migration を流して D1 の prepare/bind/run/all/batch の形だけを写した fake。batch は 1 つのトランザクション
export function fakeD1() {
	const sqlite = new DatabaseSync(":memory:");
	const dir = join(import.meta.dirname, "../migrations");
	for (const f of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) sqlite.exec(readFileSync(join(dir, f), "utf8"));
	const batches: Bound[][] = [];

	const stmt = (sql: string, params: unknown[] = []) => ({
		sql,
		params,
		bind: (...p: unknown[]) => stmt(sql, p),
		run: async () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...(params as never[])).changes) } }),
		all: async () => ({ results: sqlite.prepare(sql).all(...(params as never[])) }),
	});
	const db = {
		prepare: (sql: string) => stmt(sql),
		batch: vi.fn(async (stmts: Bound[]) => {
			batches.push(stmts);
			sqlite.exec("BEGIN");
			try {
				const out = stmts.map((s) => ({
					results: [],
					meta: { changes: Number(sqlite.prepare(s.sql).run(...(s.params as never[])).changes) },
				}));
				sqlite.exec("COMMIT");
				return out;
			} catch (e) {
				sqlite.exec("ROLLBACK");
				throw e;
			}
		}),
	};
	const query = <T>(sql: string) => sqlite.prepare(sql).all() as T[];
	return { db: db as unknown as D1Database, batches, query, sqlite };
}

export function martRow(i: number, version: string) {
	return {
		supply_point_id: `seven-eleven:${String(i).padStart(5, "0")}`,
		chain: "seven-eleven",
		store_id: String(i),
		name: `店${i}`,
		address: null,
		detail_url: null,
		lat: 35 + i / 1e5,
		lng: 139,
		open_24h: null as boolean | null,
		hours: [] as { day: string; open: string; close: string }[],
		hours_note: null as string | null,
		closure_note: null as string | null,
		parking: null as boolean | null,
		accessible_toilet: null as boolean | null,
		atm: null as boolean | null,
		eat_in: null as boolean | null,
		status: "open",
		first_seen_at: "2026-01-01T00:00:00Z",
		last_seen_at: "2026-11-30T00:00:00Z",
		closed_detected_at: null,
		mart_version: version,
	};
}

// D1 の列の並びは migration で足した列が後ろに付くので、列名を指定して入れる
export function insertRow(sqlite: DatabaseSync, r: ReturnType<typeof martRow>, syncVersion: string) {
	const values: Record<string, unknown> = {
		...r,
		hours: r.hours.length > 0 ? JSON.stringify(r.hours) : null,
		sync_version: syncVersion,
	};
	for (const k of ["open_24h", "parking", "accessible_toilet", "atm", "eat_in"]) values[k] = values[k] === null ? null : values[k] ? 1 : 0;
	const cols = Object.keys(values);
	sqlite.prepare(`INSERT INTO supply_points (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`).run(...(Object.values(values) as never[]));
}

export const CHAIN_ATTRIBUTES = [
	{ chain: "seven-eleven", attribute: "atm", provided: true },
	{ chain: "seven-eleven", attribute: "parking", provided: false },
];

export function fakeEnv() {
	const d1 = fakeD1();
	const sendBatch = vi.fn(async (_: unknown[]) => {});
	const env = {
		BQ_PROJECT_ID: "p",
		BQ_LOCATION: "l",
		BQ_MART_DATASET: "supply_points_mart",
		GATUS_URL: "https://status.example",
		GCP_SERVICE_ACCOUNT_KEY: "{}",
		GATUS_TOKEN: "gt",
		CF_ACCESS_CLIENT_ID: "cid",
		CF_ACCESS_CLIENT_SECRET: "cs",
		DB: d1.db,
		QUEUE_DISTRIBUTE: { sendBatch },
	} as unknown as DistributorEnv;
	return { env, sendBatch, ...d1 };
}

export function fakeMessage(body: DistributeMessage) {
	return { body, ack: vi.fn(), retry: vi.fn() } as unknown as Message<DistributeMessage> & { ack: ReturnType<typeof vi.fn>; retry: ReturnType<typeof vi.fn> };
}

// BigQuery の jobs.query への fetch を差し替える。応答は 1 列目に値を持つ行の配列
// chain_attributes を読む問い合わせには、attributes を既定で返す
export function stubBigQuery(
	handler: (body: { query: string; queryParameters?: { name: string; parameterValue: { value: string } }[] }) => string[],
	attributes: { chain: string; attribute: string; provided: boolean }[] = CHAIN_ATTRIBUTES,
) {
	const calls: { query: string; params: Record<string, string> }[] = [];
	const gatus: string[] = [];
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string, init?: RequestInit) => {
			if (String(url).startsWith("https://status.example")) {
				gatus.push(String(url));
				return new Response("", { status: 200 });
			}
			const body = JSON.parse(String(init?.body));
			calls.push({
				query: body.query,
				params: Object.fromEntries((body.queryParameters ?? []).map((p: { name: string; parameterValue: { value: string } }) => [p.name, p.parameterValue.value])),
			});
			const values = String(body.query).includes("chain_attributes") ? attributes.map((a) => JSON.stringify(a)) : handler(body);
			const rows = values.map((v) => ({ f: [{ v }] }));
			return new Response(JSON.stringify({ jobComplete: true, rows }), { status: 200 });
		}),
	);
	return { calls, gatus };
}

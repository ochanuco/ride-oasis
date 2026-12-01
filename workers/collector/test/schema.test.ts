import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { RUNS_COLUMNS, SHARD_RESULTS_COLUMNS, STORE_SNAPSHOTS_COLUMNS } from "../src/schema.ts";

describe("schemas/*.json", () => {
	it.each([
		["store_snapshots", STORE_SNAPSHOTS_COLUMNS],
		["runs", RUNS_COLUMNS],
		["shard_results", SHARD_RESULTS_COLUMNS],
	])("%s は src/schema.ts と一致する", (name, cols) => {
		const json = JSON.parse(readFileSync(join(import.meta.dirname, `../schemas/${name}.json`), "utf8"));
		expect(json).toEqual(cols);
	});

	it("列名は設計文書の表どおり", () => {
		expect(STORE_SNAPSHOTS_COLUMNS.map((c) => c.name)).toEqual(["run_id", "chain", "shard_key", "store_id", "fetched_at", "source_url", "payload_json"]);
		expect(RUNS_COLUMNS.map((c) => c.name)).toEqual(["run_id", "chain", "started_at", "expected_shards"]);
		expect(SHARD_RESULTS_COLUMNS.map((c) => c.name)).toEqual(["run_id", "chain", "shard_key", "status", "item_count", "http_status", "error", "started_at", "finished_at"]);
	});
});

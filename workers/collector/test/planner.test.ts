import { describe, expect, it } from "vitest";
import { newRunId, planRun } from "../src/planner.ts";
import { fakeEnv, fakeSink } from "./helpers.ts";

describe("planner", () => {
	it("有効な各チェーンに 47 shard を積み、チェーンごとの runs を 1 行ずつ書く", async () => {
		const { env, sendBatch, sendBatchLawson, sendBatchSeven } = fakeEnv();
		const s = fakeSink();
		const now = new Date("2026-11-29T16:00:00Z");
		const runId = await planRun(env, s.sink, now);

		expect(runId).toBe("20261129T160000Z");
		const started_at = now.toISOString();
		expect(s.runs).toEqual([
			{ run_id: runId, chain: "daily-yamazaki", started_at, expected_shards: 47 },
			{ run_id: runId, chain: "lawson", started_at, expected_shards: 47 },
			{ run_id: runId, chain: "seven-eleven", started_at, expected_shards: 47 },
		]);
		const sentOf = (fn: typeof sendBatch) => (fn.mock.calls as unknown as { body: { chain: string; shard_key: string } }[][][]).flatMap((c) => c[0]!);
		for (const [fn, chain] of [
			[sendBatch, "daily-yamazaki"],
			[sendBatchLawson, "lawson"],
			[sendBatchSeven, "seven-eleven"],
		] as const) {
			const sent = sentOf(fn);
			expect(sent).toHaveLength(47);
			expect(sent.every((m) => m.body.chain === chain)).toBe(true);
			expect(sent[0]?.body).toEqual({ run_id: runId, chain, shard_key: "01" });
			expect(sent[46]?.body.shard_key).toBe("47");
		}
	});

	it("sendBatch は100件以下ずつ", async () => {
		const { env, sendBatch, sendBatchLawson, sendBatchSeven } = fakeEnv();
		await planRun(env, fakeSink().sink, new Date());
		for (const fn of [sendBatch, sendBatchLawson, sendBatchSeven])
			for (const c of fn.mock.calls as unknown as unknown[][][]) expect(c[0]!.length).toBeLessThanOrEqual(100);
	});

	it("run_id は ISO 時刻から作る", () => {
		expect(newRunId(new Date("2026-01-02T03:04:05.678Z"))).toBe("20260102T030405Z");
	});
});

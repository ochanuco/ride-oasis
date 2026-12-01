import { describe, expect, it } from "vitest";
import { newRunId, planRun } from "../src/planner.ts";
import { fakeEnv, fakeSink } from "./helpers.ts";

const EXPECTED = [
	{ chain: "daily-yamazaki", binding: "QUEUE_DAILY_YAMAZAKI", shards: 47, first: "01", last: "47" },
	{ chain: "lawson", binding: "QUEUE_LAWSON", shards: 47, first: "01", last: "47" },
	{ chain: "seven-eleven", binding: "QUEUE_SEVEN_ELEVEN", shards: 47, first: "01", last: "47" },
	{ chain: "familymart", binding: "QUEUE_FAMILYMART", shards: 1, first: "all", last: "all" },
	{ chain: "ministop", binding: "QUEUE_MINISTOP", shards: 1, first: "all", last: "all" },
	{ chain: "sukiya", binding: "QUEUE_SUKIYA", shards: 1, first: "all", last: "all" },
	{ chain: "nakau", binding: "QUEUE_NAKAU", shards: 1, first: "all", last: "all" },
	{ chain: "michi-no-eki", binding: "QUEUE_MICHI_NO_EKI", shards: 47, first: "10", last: "56" },
] as const;

describe("planner", () => {
	it("有効な各チェーンの shard をそれぞれの Queue に積み、チェーンごとの runs を 1 行ずつ書く", async () => {
		const { env, queues } = fakeEnv();
		const s = fakeSink();
		const now = new Date("2026-11-29T16:00:00Z");
		const runId = await planRun(env, s.sink, now);

		expect(runId).toBe("20261129T160000Z");
		const started_at = now.toISOString();
		expect(s.runs).toEqual(EXPECTED.map((e) => ({ run_id: runId, chain: e.chain, started_at, expected_shards: e.shards })));
		for (const e of EXPECTED) {
			const sent = (queues[e.binding].mock.calls as unknown as { body: { chain: string; shard_key: string } }[][][]).flatMap((c) => c[0]!);
			expect(sent).toHaveLength(e.shards);
			expect(sent.every((m) => m.body.chain === e.chain)).toBe(true);
			expect(sent[0]?.body).toEqual({ run_id: runId, chain: e.chain, shard_key: e.first });
			expect(sent.at(-1)?.body.shard_key).toBe(e.last);
		}
	});

	it("sendBatch は100件以下ずつ", async () => {
		const { env, queues } = fakeEnv();
		await planRun(env, fakeSink().sink, new Date());
		for (const fn of Object.values(queues))
			for (const c of fn.mock.calls as unknown as unknown[][][]) expect(c[0]!.length).toBeLessThanOrEqual(100);
	});

	it("run_id は ISO 時刻から作る", () => {
		expect(newRunId(new Date("2026-01-02T03:04:05.678Z"))).toBe("20260102T030405Z");
	});
});

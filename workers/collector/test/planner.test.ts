import { describe, expect, it } from "vitest";
import { newRunId, planRun } from "../src/planner.ts";
import { fakeEnv, fakeSink } from "./helpers.ts";

describe("planner", () => {
	it("47 shard を積み、expected_shards 47 の runs を1行書く", async () => {
		const { env, sendBatch } = fakeEnv();
		const s = fakeSink();
		const now = new Date("2026-11-29T16:00:00Z");
		const runId = await planRun(env, s.sink, now);

		expect(runId).toBe("20261129T160000Z");
		expect(s.runs).toEqual([{ run_id: runId, chain: "daily-yamazaki", started_at: now.toISOString(), expected_shards: 47 }]);
		const sent = (sendBatch.mock.calls as unknown as { body: { shard_key: string } }[][][]).flatMap((c) => c[0]!);
		expect(sent).toHaveLength(47);
		expect(sent[0]?.body).toEqual({ run_id: runId, chain: "daily-yamazaki", shard_key: "01" });
		expect(sent[46]?.body.shard_key).toBe("47");
	});

	it("sendBatch は100件以下ずつ", async () => {
		const { env, sendBatch } = fakeEnv();
		await planRun(env, fakeSink().sink, new Date());
		for (const c of sendBatch.mock.calls as unknown as unknown[][][]) expect(c[0]!.length).toBeLessThanOrEqual(100);
	});

	it("run_id は ISO 時刻から作る", () => {
		expect(newRunId(new Date("2026-01-02T03:04:05.678Z"))).toBe("20260102T030405Z");
	});
});

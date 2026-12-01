import { afterEach, describe, expect, it, vi } from "vitest";
import { closeRuns, summarizeRuns } from "../src/closer.ts";
import type { ShardStatusRow } from "../src/closer.ts";
import { externalEndpointUrl } from "../src/gatus.ts";
import { fakeEnv, fakeKv, fakeSink } from "./helpers.ts";

afterEach(() => vi.unstubAllGlobals());

const run = (started_at: string, expected_shards = 3) => ({ run_id: "r1", chain: "c", started_at, expected_shards });
const row = (shard_key: string, status: ShardStatusRow["status"], finished_at: string): ShardStatusRow => ({
	run_id: "r1",
	chain: "c",
	shard_key,
	status,
	finished_at,
});
const NOW = new Date("2026-11-30T10:00:00Z");

describe("summarizeRuns", () => {
	it("全 shard が succeeded なら完全な回", () => {
		const [s] = summarizeRuns(
			[run("2026-11-30T08:00:00Z")],
			[row("a", "succeeded", "2026-11-30T08:01:00Z"), row("b", "succeeded", "2026-11-30T08:02:00Z"), row("c", "succeeded", "2026-11-30T08:03:00Z")],
			NOW,
		);
		expect(s).toMatchObject({ resolved: true, complete: true, succeeded: 3, missing: 0 });
	});

	it("同じ shard_key は最新の行が勝つ（failed のあとの succeeded は成功）", () => {
		const [s] = summarizeRuns(
			[run("2026-11-30T08:00:00Z", 2)],
			[row("a", "failed", "2026-11-30T08:01:00Z"), row("a", "succeeded", "2026-11-30T08:05:00Z"), row("b", "succeeded", "2026-11-30T08:02:00Z")],
			NOW,
		);
		expect(s).toMatchObject({ complete: true, failed: 0, succeeded: 2 });
	});

	it("最新が failed なら、先に succeeded があっても不完全", () => {
		const [s] = summarizeRuns(
			[run("2026-11-30T08:00:00Z", 1)],
			[row("a", "succeeded", "2026-11-30T08:01:00Z"), row("a", "failed", "2026-11-30T08:05:00Z")],
			NOW,
		);
		expect(s).toMatchObject({ resolved: true, complete: false, failed: 1 });
	});

	it("halted を含む回は結果がそろっていても不完全", () => {
		const [s] = summarizeRuns(
			[run("2026-11-30T08:00:00Z", 2)],
			[row("a", "succeeded", "2026-11-30T08:01:00Z"), row("b", "halted", "2026-11-30T08:02:00Z")],
			NOW,
		);
		expect(s).toMatchObject({ resolved: true, complete: false, halted: 1 });
	});

	it("結果が足りなければ 20 時間まで待ち、過ぎたら不完全として確定する", () => {
		const rows = [row("a", "succeeded", "2026-11-30T08:01:00Z")];
		expect(summarizeRuns([run("2026-11-30T08:00:00Z")], rows, NOW)[0]).toMatchObject({ resolved: false, missing: 2 });
		expect(summarizeRuns([run("2026-11-29T13:00:00Z")], rows, NOW)[0]).toMatchObject({ resolved: true, complete: false, missing: 2 });
	});
});

describe("closeRuns", () => {
	function stubBq(runs: object[], results: object[]) {
		const gatus: string[] = [];
		const answers = [runs, results];
		vi.stubGlobal(
			"fetch",
			vi.fn(async (url: string) => {
				if (String(url).includes("/external")) {
					gatus.push(String(url));
					return new Response(null, { status: 200 });
				}
				const list = answers.shift() ?? [];
				return Response.json({ jobComplete: true, rows: list.map((o) => ({ f: [{ v: JSON.stringify(o) }] })) });
			}),
		);
		return gatus;
	}

	it("そろった run を Gatus に送り、同じ run は2回送らない", async () => {
		const kv = fakeKv();
		const { env } = fakeEnv(kv);
		const gatus = stubBq(
			[run("2026-11-30T08:00:00Z", 2)],
			[row("a", "succeeded", "2026-11-30T08:01:00Z"), row("b", "failed", "2026-11-30T08:02:00Z")],
		);
		const out = await closeRuns(env, fakeSink().sink, NOW);
		expect(out).toHaveLength(1);
		expect(gatus[0]).toContain("/api/v1/endpoints/ride-oasis_collect-c/external");
		expect(gatus[0]).toContain("success=false");
		expect(gatus[0]).toContain("failed+1");
		expect(kv.store.has("reported:r1:c")).toBe(true);

		stubBq([run("2026-11-30T08:00:00Z", 2)], [row("a", "succeeded", "2026-11-30T08:01:00Z"), row("b", "failed", "2026-11-30T08:02:00Z")]);
		expect(await closeRuns(env, fakeSink().sink, NOW)).toHaveLength(0);
	});

	it("完全な回は success=true、まだ終わっていない run は送らない", async () => {
		const { env } = fakeEnv();
		const gatus = stubBq(
			[run("2026-11-30T08:00:00Z", 1), { ...run("2026-11-30T09:00:00Z", 2), run_id: "r2" }],
			[row("a", "succeeded", "2026-11-30T08:01:00Z")],
		);
		await closeRuns(env, fakeSink().sink, NOW);
		expect(gatus).toHaveLength(1);
		expect(gatus[0]).toContain("success=true");
		expect(externalEndpointUrl("https://s", "k", { success: true, durationMs: 1 })).toContain("success=true");
	});
});

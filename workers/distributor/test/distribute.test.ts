import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handleChunk, handleDlq } from "../src/consumer.ts";
import { runDistributeCron } from "../src/cron.ts";
import { finalizeIfComplete } from "../src/finalize.ts";
import { fakeEnv, fakeMessage, insertRow, martRow, stubBigQuery } from "./helpers.ts";

vi.mock("../src/google.ts", () => ({ fetchGoogleAccessToken: async () => "token" }));

const NOW = new Date("2026-11-30T01:00:00Z");

const versionRow = (version: string, n: number) => JSON.stringify({ mart_version: version, n: String(n) });
const meta = (e: ReturnType<typeof fakeEnv>) => Object.fromEntries(e.query<{ key: string; value: string }>("SELECT key, value FROM meta").map((r) => [r.key, r.value]));
const setMeta = (e: ReturnType<typeof fakeEnv>, kv: Record<string, string>) => {
	for (const [k, v] of Object.entries(kv)) e.sqlite.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)").run(k, v);
};
const chunksOf = (calls: unknown[][]) => calls.flatMap((c) => (c[0] as { body: { chunk: number } }[]).map((m) => m.body.chunk));

beforeEach(() => {
	vi.spyOn(console, "log").mockImplementation(() => {});
	vi.spyOn(console, "warn").mockImplementation(() => {});
	vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

describe("cron", () => {
	it("mart と D1 のバージョンが同じで pending もなければ何もしない", async () => {
		const e = fakeEnv();
		setMeta(e, { current_version: "v1" });
		stubBigQuery(() => [versionRow("v1", 2500)]);
		await runDistributeCron(e.env, NOW);
		expect(e.sendBatch).not.toHaveBeenCalled();
		expect(e.batches).toHaveLength(0);
	});

	it("新しいバージョンなら pending を記録し、ceil(件数/1000) 個の chunk を積む", async () => {
		const e = fakeEnv();
		setMeta(e, { current_version: "v1" });
		e.sqlite.prepare("INSERT INTO sync_chunks VALUES ('old', 0, 'x')").run();
		stubBigQuery(() => [versionRow("v2", 2500)]);
		await runDistributeCron(e.env, NOW);

		expect(meta(e)).toMatchObject({ current_version: "v1", pending_version: "v2", pending_chunks: "3", pending_count: "2500", pending_started_at: NOW.toISOString() });
		expect(chunksOf(e.sendBatch.mock.calls)).toEqual([0, 1, 2]);
		expect(e.sendBatch.mock.calls[0]?.[0]).toContainEqual({ body: { version: "v2", chunk: 2 } });
		expect(e.query("SELECT * FROM sync_chunks")).toHaveLength(0);
	});

	it("101 chunk 以上は sendBatch を 100 件ずつに分ける", async () => {
		const e = fakeEnv();
		stubBigQuery(() => [versionRow("v2", 101_000)]);
		await runDistributeCron(e.env, NOW);
		expect(e.sendBatch.mock.calls.map((c) => (c[0] as unknown[]).length)).toEqual([100, 1]);
	});

	it("途中のバージョンが残っていれば、終わっていない chunk だけ積み直す", async () => {
		const e = fakeEnv();
		setMeta(e, { pending_version: "v2", pending_chunks: "4", pending_count: "3500", pending_started_at: "x" });
		e.sqlite.prepare("INSERT INTO sync_chunks VALUES ('v2', 0, 'x'), ('v2', 2, 'x')").run();
		stubBigQuery(() => [versionRow("v2", 3500)]);
		await runDistributeCron(e.env, NOW);
		expect(chunksOf(e.sendBatch.mock.calls)).toEqual([1, 3]);
	});

	it("pending が古いバージョンなら捨てて、新しいバージョンで最初からやり直す", async () => {
		const e = fakeEnv();
		setMeta(e, { pending_version: "v2", pending_chunks: "4", pending_count: "3500", pending_started_at: "x" });
		e.sqlite.prepare("INSERT INTO sync_chunks VALUES ('v2', 0, 'x')").run();
		stubBigQuery(() => [versionRow("v3", 1200)]);
		await runDistributeCron(e.env, NOW);
		expect(meta(e)).toMatchObject({ pending_version: "v3", pending_chunks: "2" });
		expect(chunksOf(e.sendBatch.mock.calls)).toEqual([0, 1]);
		expect(e.query("SELECT * FROM sync_chunks")).toHaveLength(0);
	});

	it("mart のバージョンが複数あれば異常として失敗する", async () => {
		const e = fakeEnv();
		stubBigQuery(() => [versionRow("v1", 1), versionRow("v2", 1)]);
		await expect(runDistributeCron(e.env, NOW)).rejects.toThrow(/expected exactly one/);
	});
});

describe("consumer", () => {
	const startV2 = (e: ReturnType<typeof fakeEnv>, count = 1500) =>
		setMeta(e, { current_version: "v1", pending_version: "v2", pending_chunks: String(Math.ceil(count / 1000)), pending_count: String(count), pending_started_at: NOW.toISOString() });

	it("chunk を読み、sync_version を付けて upsert し、完了した chunk を記録する", async () => {
		const e = fakeEnv();
		startV2(e);
		const bq = stubBigQuery(() => Array.from({ length: 1000 }, (_, i) => JSON.stringify(martRow(i, "v2"))));
		const m = fakeMessage({ version: "v2", chunk: 0 });
		await handleChunk(e.env, m);

		expect(bq.calls[0]?.params).toEqual({ v: "v2", offset: "0" });
		expect(bq.calls[0]?.query).toContain("ORDER BY supply_point_id");
		expect(e.query<{ n: number }>("SELECT COUNT(*) AS n FROM supply_points WHERE sync_version = 'v2'")[0]?.n).toBe(1000);
		expect(e.query("SELECT version, chunk FROM sync_chunks")).toEqual([{ version: "v2", chunk: 0 }]);
		expect(meta(e).current_version).toBe("v1");
		expect(m.ack).toHaveBeenCalled();
	});

	it("同じ chunk を 2 度流しても行も記録も増えない", async () => {
		const e = fakeEnv();
		startV2(e);
		stubBigQuery(() => Array.from({ length: 1000 }, (_, i) => JSON.stringify(martRow(i, "v2"))));
		await handleChunk(e.env, fakeMessage({ version: "v2", chunk: 0 }));
		await handleChunk(e.env, fakeMessage({ version: "v2", chunk: 0 }));
		expect(e.query("SELECT * FROM supply_points")).toHaveLength(1000);
		expect(e.query("SELECT * FROM sync_chunks")).toHaveLength(1);
	});

	it("pending が別のバージョンなら BigQuery も D1 も触らずに ack する", async () => {
		const e = fakeEnv();
		startV2(e);
		const bq = stubBigQuery(() => []);
		const m = fakeMessage({ version: "v1.5", chunk: 0 });
		await handleChunk(e.env, m);
		expect(bq.calls).toHaveLength(0);
		expect(e.batches).toHaveLength(0);
		expect(m.ack).toHaveBeenCalled();
	});

	it("mart が差し替わって行が返らなければ、書かずに ack する", async () => {
		const e = fakeEnv();
		startV2(e);
		stubBigQuery(() => []);
		const m = fakeMessage({ version: "v2", chunk: 1 });
		await handleChunk(e.env, m);
		expect(e.batches).toHaveLength(0);
		expect(m.ack).toHaveBeenCalled();
		expect(m.retry).not.toHaveBeenCalled();
	});

	it("返った行のバージョンが違えば、書かずに ack する", async () => {
		const e = fakeEnv();
		startV2(e, 3);
		stubBigQuery(() => [0, 1, 2].map((i) => JSON.stringify(martRow(i, i === 1 ? "v3" : "v2"))));
		const m = fakeMessage({ version: "v2", chunk: 0 });
		await handleChunk(e.env, m);
		expect(e.batches).toHaveLength(0);
		expect(m.ack).toHaveBeenCalled();
	});

	it("BigQuery が失敗したら再試行に回す", async () => {
		const e = fakeEnv();
		startV2(e);
		vi.stubGlobal("fetch", vi.fn(async () => new Response("boom", { status: 500 })));
		const m = fakeMessage({ version: "v2", chunk: 0 });
		await handleChunk(e.env, m);
		expect(m.retry).toHaveBeenCalled();
		expect(m.ack).not.toHaveBeenCalled();
	});

	it("最後の chunk で古い行を消し、バージョンを進め、Gatus に成功を送る", async () => {
		const e = fakeEnv();
		startV2(e);
		e.sqlite.prepare("INSERT INTO sync_chunks VALUES ('v2', 0, 'x')").run();
		for (let i = 0; i < 3; i++) insertRow(e.sqlite, martRow(i, "v1"), "v1");
		// 0 番は v2 でも残る店、1 と 2 は v2 で消える店
		const bq = stubBigQuery(() => Array.from({ length: 500 }, (_, i) => JSON.stringify(martRow(i === 0 ? 0 : 1000 + i, "v2"))));
		const m = fakeMessage({ version: "v2", chunk: 1 });
		await handleChunk(e.env, m);

		const rows = e.query<{ sync_version: string }>("SELECT sync_version FROM supply_points");
		expect(new Set(rows.map((r) => r.sync_version))).toEqual(new Set(["v2"]));
		expect(rows).toHaveLength(500);
		expect(meta(e)).toEqual({ current_version: "v2" });
		expect(e.query("SELECT * FROM sync_chunks")).toHaveLength(0);
		expect(bq.gatus).toHaveLength(1);
		expect(bq.gatus[0]).toContain("/api/v1/endpoints/ride-oasis_distribute/external?success=true");
		expect(m.ack).toHaveBeenCalled();
	});
});

describe("finalize", () => {
	it("2 回呼んでも 2 回目は何も変えず、Gatus にも送らない", async () => {
		const e = fakeEnv();
		setMeta(e, { pending_version: "v2", pending_chunks: "1", pending_count: "1", pending_started_at: NOW.toISOString() });
		e.sqlite.prepare("INSERT INTO sync_chunks VALUES ('v2', 0, 'x')").run();
		const bq = stubBigQuery(() => []);

		expect(await finalizeIfComplete(e.env, "v2", NOW)).toBe(true);
		expect(await finalizeIfComplete(e.env, "v2", NOW)).toBe(false);
		expect(meta(e)).toEqual({ current_version: "v2" });
		expect(bq.gatus).toHaveLength(1);
	});

	it("別の配布に切り替わった後に届いた終了処理は、新しい配布の行を消さない", async () => {
		const e = fakeEnv();
		setMeta(e, { current_version: "v1", pending_version: "v3", pending_chunks: "2", pending_count: "2", pending_started_at: "x" });
		e.sqlite.prepare("INSERT INTO sync_chunks VALUES ('v2', 0, 'x'), ('v3', 0, 'x')").run();
		insertRow(e.sqlite, martRow(0, "v3"), "v3");
		stubBigQuery(() => []);
		expect(await finalizeIfComplete(e.env, "v2", NOW)).toBe(false);
		expect(e.query("SELECT * FROM supply_points")).toHaveLength(1);
		expect(meta(e).current_version).toBe("v1");
	});

	it("全 chunk が終わっているのに終了処理だけ漏れていても、cron が完了させる", async () => {
		const e = fakeEnv();
		setMeta(e, { current_version: "v1", pending_version: "v2", pending_chunks: "1", pending_count: "1", pending_started_at: NOW.toISOString() });
		e.sqlite.prepare("INSERT INTO sync_chunks VALUES ('v2', 0, 'x')").run();
		stubBigQuery(() => [versionRow("v2", 1)]);
		await runDistributeCron(e.env, NOW);
		expect(meta(e)).toEqual({ current_version: "v2" });
		expect(e.sendBatch).not.toHaveBeenCalled();
	});
});

describe("店舗の属性", () => {
	const ATTRS = ["open_24h", "hours", "hours_note", "closure_note", "parking", "accessible_toilet", "atm", "eat_in"].join(", ");
	const start = (e: ReturnType<typeof fakeEnv>, count: number) =>
		setMeta(e, { current_version: "v1", pending_version: "v2", pending_chunks: "2", pending_count: String(count), pending_started_at: NOW.toISOString() });
	const maxParams = (e: ReturnType<typeof fakeEnv>) => Math.max(...e.batches.flat().map((s) => s.params.length));

	it("真偽値を 0/1 に直し、false と null を区別したまま入れ、hours は JSON 配列の文字列にする", async () => {
		const e = fakeEnv();
		start(e, 1002);
		const full = {
			...martRow(0, "v2"),
			open_24h: false,
			hours: [
				{ day: "mon", open: "07:00", close: "25:00" },
				{ day: "holiday", open: "08:00", close: "22:00" },
			],
			hours_note: "祝日は短縮営業\n詳しくは店舗へ",
			closure_note: "12月31日は休業",
			parking: true,
			accessible_toilet: false,
			atm: null,
			eat_in: true,
		};
		stubBigQuery(() => [JSON.stringify(full), JSON.stringify(martRow(1, "v2"))]);
		await handleChunk(e.env, fakeMessage({ version: "v2", chunk: 1 }));

		expect(e.query(`SELECT ${ATTRS} FROM supply_points ORDER BY supply_point_id`)).toEqual([
			{
				open_24h: 0,
				hours: JSON.stringify(full.hours),
				hours_note: "祝日は短縮営業\n詳しくは店舗へ",
				closure_note: "12月31日は休業",
				parking: 1,
				accessible_toilet: 0,
				atm: null,
				eat_in: 1,
			},
			// mart では hours のない店舗も空の配列になっている
			{ open_24h: null, hours: null, hours_note: null, closure_note: null, parking: null, accessible_toilet: null, atm: null, eat_in: null },
		]);
		expect(maxParams(e)).toBeLessThanOrEqual(100);
	});

	it("mart で属性が null に変われば、前の版の値を残さず null で上書きする", async () => {
		const e = fakeEnv();
		start(e, 1001);
		insertRow(e.sqlite, { ...martRow(0, "v1"), open_24h: true, atm: true, hours: [{ day: "daily", open: "06:00", close: "23:00" }], hours_note: "古い注記" }, "v1");
		stubBigQuery(() => [JSON.stringify(martRow(0, "v2"))]);
		await handleChunk(e.env, fakeMessage({ version: "v2", chunk: 1 }));
		expect(e.query("SELECT open_24h, atm, hours, hours_note, sync_version FROM supply_points")).toEqual([
			{ open_24h: null, atm: null, hours: null, hours_note: null, sync_version: "v2" },
		]);
	});

	it("バージョンを進めるとき、chain_attributes を mart の内容にすべて置き換える", async () => {
		const e = fakeEnv();
		setMeta(e, { current_version: "v1", pending_version: "v2", pending_chunks: "1", pending_count: "1", pending_started_at: NOW.toISOString() });
		e.sqlite.prepare("INSERT INTO sync_chunks VALUES ('v2', 0, 'x')").run();
		e.sqlite.prepare("INSERT INTO chain_attributes VALUES ('lawson', 'atm', 1), ('seven-eleven', 'atm', 0)").run();
		const attributes = [
			{ chain: "seven-eleven", attribute: "atm", provided: true },
			{ chain: "seven-eleven", attribute: "eat_in", provided: false },
			{ chain: "michi-no-eki", attribute: "atm", provided: false },
		];
		const bq = stubBigQuery(() => [], attributes);

		expect(await finalizeIfComplete(e.env, "v2", NOW)).toBe(true);
		expect(bq.calls.some((c) => c.query.includes("`p.supply_points_mart.chain_attributes`"))).toBe(true);
		expect(e.query("SELECT chain, attribute, provided FROM chain_attributes ORDER BY chain, attribute")).toEqual([
			{ chain: "michi-no-eki", attribute: "atm", provided: 0 },
			{ chain: "seven-eleven", attribute: "atm", provided: 1 },
			{ chain: "seven-eleven", attribute: "eat_in", provided: 0 },
		]);
		expect(maxParams(e)).toBeLessThanOrEqual(100);
	});

	it("別の配布に切り替わった後に届いた終了処理は、chain_attributes も変えない", async () => {
		const e = fakeEnv();
		setMeta(e, { current_version: "v1", pending_version: "v3", pending_chunks: "1", pending_count: "1", pending_started_at: "x" });
		e.sqlite.prepare("INSERT INTO sync_chunks VALUES ('v2', 0, 'x')").run();
		e.sqlite.prepare("INSERT INTO chain_attributes VALUES ('lawson', 'atm', 1)").run();
		stubBigQuery(() => []);
		expect(await finalizeIfComplete(e.env, "v2", NOW)).toBe(false);
		expect(e.query("SELECT chain, attribute, provided FROM chain_attributes")).toEqual([{ chain: "lawson", attribute: "atm", provided: 1 }]);
	});

	it("mart の chain_attributes が空なら、バージョンを進めずに失敗する", async () => {
		const e = fakeEnv();
		setMeta(e, { current_version: "v1", pending_version: "v2", pending_chunks: "1", pending_count: "1", pending_started_at: NOW.toISOString() });
		e.sqlite.prepare("INSERT INTO sync_chunks VALUES ('v2', 0, 'x')").run();
		e.sqlite.prepare("INSERT INTO chain_attributes VALUES ('lawson', 'atm', 1)").run();
		stubBigQuery(() => [], []);
		await expect(finalizeIfComplete(e.env, "v2", NOW)).rejects.toThrow(/chain_attributes/);
		expect(meta(e)).toMatchObject({ current_version: "v1", pending_version: "v2" });
		expect(e.query("SELECT * FROM chain_attributes")).toHaveLength(1);
	});
});

describe("DLQ", () => {
	it("chunk の情報を付けて Gatus に失敗を送り、ack する", async () => {
		const e = fakeEnv();
		const bq = stubBigQuery(() => []);
		const m = fakeMessage({ version: "v2", chunk: 7 });
		await handleDlq(e.env, m);
		expect(bq.gatus[0]).toContain("success=false");
		expect(new URL(bq.gatus[0] as string).searchParams.get("error")).toContain("chunk 7 of v2");
		expect(m.ack).toHaveBeenCalled();
	});
});

import { afterEach, describe, expect, it, vi } from "vitest";
import * as chains from "../src/chains/index.ts";
import type { ChainModule } from "../src/chains/types.ts";
import { handleDlq, handleShard, HALT_TTL_SECONDS } from "../src/consumer.ts";
import { HaltError } from "../src/polite.ts";
import { INSERT_CHUNK, openSink } from "../src/sink.ts";
import { fakeEnv, fakeKv, fakeMessage, fakeSink } from "./helpers.ts";

const body = { run_id: "r1", chain: "daily-yamazaki", shard_key: "13" };
const chain = chains.ENABLED_CHAINS[0] as ChainModule;

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

describe("consumer", () => {
	it("成功したら raw に書き、succeeded を記録して ack する", async () => {
		vi.spyOn(chain, "fetchShard").mockResolvedValue({
			stores: [
				{ store_id: "a", source_url: "u", payload: { x: 1 } },
				{ store_id: "b", source_url: "u", payload: { x: 2 } },
			],
		});
		const { env } = fakeEnv();
		const s = fakeSink();
		const m = fakeMessage(body);
		await handleShard(env, s.sink, m);

		expect(s.snapshots).toHaveLength(2);
		expect(s.snapshots[0]).toMatchObject({ run_id: "r1", chain: "daily-yamazaki", shard_key: "13", store_id: "a", payload_json: '{"x":1}' });
		expect(s.results[0]).toMatchObject({ status: "succeeded", item_count: 2 });
		expect(m.ack).toHaveBeenCalled();
		expect(m.retry).not.toHaveBeenCalled();
	});

	it.each([429, 403])("HTTP %i で停止フラグを立て、halted を記録して ack する（再試行しない）", async (status) => {
		vi.spyOn(chain, "fetchShard").mockRejectedValue(new HaltError(status, "https://x"));
		const { env, kv } = fakeEnv();
		const s = fakeSink();
		const m = fakeMessage(body);
		await handleShard(env, s.sink, m);

		expect(kv.puts[0]).toMatchObject({ key: "halt:r1:daily-yamazaki", opts: { expirationTtl: HALT_TTL_SECONDS } });
		expect(s.results[0]).toMatchObject({ status: "halted", http_status: status });
		expect(s.snapshots).toHaveLength(0);
		expect(m.ack).toHaveBeenCalled();
		expect(m.retry).not.toHaveBeenCalled();
	});

	it("その他のエラーは60秒後に再試行する", async () => {
		vi.spyOn(chain, "fetchShard").mockRejectedValue(new Error("boom"));
		vi.spyOn(console, "error").mockImplementation(() => {});
		const { env } = fakeEnv();
		const s = fakeSink();
		const m = fakeMessage(body);
		await handleShard(env, s.sink, m);

		expect(m.retry).toHaveBeenCalledWith({ delaySeconds: 60 });
		expect(m.ack).not.toHaveBeenCalled();
		expect(s.results).toHaveLength(0);
	});

	it("停止フラグがあれば取得せずに halted を記録して ack する", async () => {
		const spy = vi.spyOn(chain, "fetchShard");
		const { env } = fakeEnv(fakeKv({ "halt:r1:daily-yamazaki": "429" }));
		const s = fakeSink();
		const m = fakeMessage(body);
		await handleShard(env, s.sink, m);

		expect(spy).not.toHaveBeenCalled();
		expect(s.results[0]).toMatchObject({ status: "halted" });
		expect(m.ack).toHaveBeenCalled();
	});

	it("DLQ に届いた shard は failed として記録して ack する", async () => {
		const s = fakeSink();
		const m = fakeMessage(body);
		await handleDlq(s.sink, m);
		expect(s.results[0]).toMatchObject({ status: "failed", shard_key: "13" });
		expect(s.results[0]?.error).toBeTruthy();
		expect(m.ack).toHaveBeenCalled();
	});
});

describe("チェーンの解決", () => {
	it.each([
		["daily-yamazaki", "QUEUE_DAILY_YAMAZAKI"],
		["lawson", "QUEUE_LAWSON"],
		["seven-eleven", "QUEUE_SEVEN_ELEVEN"],
		["familymart", "QUEUE_FAMILYMART"],
		["ministop", "QUEUE_MINISTOP"],
		["sukiya", "QUEUE_SUKIYA"],
		["nakau", "QUEUE_NAKAU"],
		["michi-no-eki", "QUEUE_MICHI_NO_EKI"],
	])("%s は専用の Queue binding を持つモジュールに解決される", (name, binding) => {
		expect(chains.chainByName(name)?.queueBinding).toBe(binding);
		expect(chains.queueName(name)).toBe(`ride-oasis-collect-${name}`);
	});

	it.each(["lawson", "seven-eleven", "familymart", "ministop", "sukiya", "nakau", "michi-no-eki"])("%s の shard を取得して raw に書く", async (name) => {
		const mod = chains.chainByName(name) as ChainModule;
		vi.spyOn(mod, "fetchShard").mockResolvedValue({ stores: [{ store_id: "a", source_url: "u", payload: { x: 1 } }] });
		const s = fakeSink();
		const m = fakeMessage({ run_id: "r1", chain: name, shard_key: "13" });
		await handleShard(fakeEnv().env, s.sink, m);
		expect(s.snapshots[0]).toMatchObject({ chain: name, store_id: "a" });
		expect(s.results[0]).toMatchObject({ chain: name, status: "succeeded" });
		expect(m.ack).toHaveBeenCalled();
	});

	it.each(["lawson", "seven-eleven"])("%s の DLQ メッセージも failed として記録する", async (name) => {
		const s = fakeSink();
		await handleDlq(s.sink, fakeMessage({ run_id: "r1", chain: name, shard_key: "13" }));
		expect(s.results[0]).toMatchObject({ chain: name, status: "failed" });
	});
});

describe("insertAll の分割", () => {
	it("1201 行は 500 / 500 / 201 行に分けて送る", async () => {
		const sizes: number[] = [];
		vi.stubGlobal(
			"fetch",
			vi.fn(async (url: string, init?: RequestInit) => {
				if (String(url).includes("oauth2")) return Response.json({ access_token: "t" });
				sizes.push(JSON.parse(String(init?.body)).rows.length);
				return Response.json({});
			}),
		);
		vi.spyOn(crypto.subtle, "importKey").mockResolvedValue({} as CryptoKey);
		vi.spyOn(crypto.subtle, "sign").mockResolvedValue(new ArrayBuffer(8));
		const { env } = fakeEnv();
		(env as { GCP_SERVICE_ACCOUNT_KEY: string }).GCP_SERVICE_ACCOUNT_KEY = JSON.stringify({
			client_email: "sa@x",
			private_key: "-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----",
		});
		const sink = await openSink(env);
		const rows = Array.from({ length: 1201 }, (_, i) => ({
			run_id: "r",
			chain: "c",
			shard_key: "s",
			store_id: String(i),
			fetched_at: "2026-01-01T00:00:00Z",
			source_url: "u",
			payload_json: "{}",
		}));
		await sink.snapshots(rows);
		expect(INSERT_CHUNK).toBe(500);
		expect(sizes).toEqual([500, 500, 201]);
	});

	// ファミリーマートは 1 shard で約 1.6 万店になる。1 店の payload は、ファミリーマートで最大 1.6KB ほど、ミニストップで 3.7KB ほどになる
	it("1 shard 16,167 行・1 行 4KB でも、1 回の insertAll は 10MB の上限を下回る", async () => {
		const bodies: number[] = [];
		vi.stubGlobal(
			"fetch",
			vi.fn(async (url: string, init?: RequestInit) => {
				if (String(url).includes("oauth2")) return Response.json({ access_token: "t" });
				bodies.push(new TextEncoder().encode(String(init?.body)).length);
				return Response.json({});
			}),
		);
		vi.spyOn(crypto.subtle, "importKey").mockResolvedValue({} as CryptoKey);
		vi.spyOn(crypto.subtle, "sign").mockResolvedValue(new ArrayBuffer(8));
		const { env } = fakeEnv();
		(env as { GCP_SERVICE_ACCOUNT_KEY: string }).GCP_SERVICE_ACCOUNT_KEY = JSON.stringify({
			client_email: "sa@x",
			private_key: "-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----",
		});
		const sink = await openSink(env);
		const payload_json = JSON.stringify({ name: "店".repeat(1300) });
		const rows = Array.from({ length: 16167 }, (_, i) => ({
			run_id: "20261129T160000Z",
			chain: "familymart",
			shard_key: "all",
			store_id: String(i).padStart(5, "0"),
			fetched_at: "2026-01-01T00:00:00Z",
			source_url: "https://store.family.co.jp/api/points",
			payload_json,
		}));
		await sink.snapshots(rows);
		expect(bodies).toHaveLength(33);
		expect(Math.max(...bodies)).toBeLessThan(10 * 1024 * 1024);
	});
});

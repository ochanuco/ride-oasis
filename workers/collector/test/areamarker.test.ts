import { afterEach, describe, expect, it, vi } from "vitest";
import { createAreamarkerChain, PREF_CODES } from "../src/chains/areamarker.ts";
import { DAILY_YAMAZAKI_CONFIG } from "../src/chains/index.ts";
import { createPoliteFetch, HaltError } from "../src/polite.ts";

afterEach(() => {
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

const hit = (id: string) => ({ fields: { kyo_id: id, name: `n${id}`, lat_en: "35.1", lon_en: "139.1" } });
const page = (ids: string[], after?: string[]) => Response.json({ result: { hits: { hit: ids.map(hit), search_after: after } } });

describe("areamarker チェーン", () => {
	const chain = createAreamarkerChain(DAILY_YAMAZAKI_CONFIG);

	it("shard は 01 から 47 の都道府県コード", () => {
		expect(chain.planShards()).toEqual(PREF_CODES);
		expect(PREF_CODES).toHaveLength(47);
		expect(PREF_CODES[0]).toBe("01");
		expect(PREF_CODES[46]).toBe("47");
	});

	it("search_after で2ページ取り、空ページで止まる", async () => {
		const bodies: Record<string, unknown>[] = [];
		const responses = [page(["1", "2"], ["2"]), page(["3"], ["3"]), page([], ["3"])];
		const fetchMock = vi.fn(async (_u: string, init?: RequestInit) => {
			bodies.push(JSON.parse(String(init?.body)));
			return responses.shift()!;
		});
		vi.stubGlobal("fetch", fetchMock);
		const out = await chain.fetchShard("13", { fetch: async (u, i) => fetchMock(u, i) as Promise<Response> });

		expect(out.stores.map((s) => s.store_id)).toEqual(["1", "2", "3"]);
		expect(out.stores[0]?.payload).toMatchObject({ lat_en: "35.1" });
		expect(out.stores[0]?.source_url).toBe(DAILY_YAMAZAKI_CONFIG.referer);
		expect(bodies).toHaveLength(3);
		expect(bodies[0]).not.toHaveProperty("search_after");
		expect(bodies[1]?.search_after).toEqual(["2"]);
	});

	it("search_after が前回と同じなら止まる", async () => {
		const responses = [page(["1"], ["1"]), page(["2"], ["1"])];
		const fetchMock = vi.fn(async (_u: string, _i?: RequestInit) => responses.shift()!);
		const out = await chain.fetchShard("01", { fetch: async (u, i) => fetchMock(u, i) });
		expect(out.stores.map((s) => s.store_id)).toEqual(["1", "2"]);
		expect(fetchMock).toHaveBeenCalledTimes(2);
	});

	it("fields を送らず、必要なヘッダと条件を付ける", async () => {
		const calls: { url: string; init: RequestInit }[] = [];
		await chain.fetchShard("47", {
			fetch: async (url, init) => {
				calls.push({ url, init: init! });
				return page([]);
			},
		});
		const call = calls[0]!;
		const body = JSON.parse(String(call.init.body));
		expect(call.url).toBe("https://ss-api.areamarker.com/v1/search-by-condition");
		expect(call.init.method).toBe("POST");
		expect(body).not.toHaveProperty("fields");
		expect(body).toMatchObject({
			paging_mode: "search_after",
			sort: "+kyo_id",
			size: 200,
			corp_id: "daily-yamazaki",
			search_conditions: [{ field: "pre_code", value: "47", comparison_operator: "=" }],
		});
		expect(call.init.headers).toEqual({
			"content-type": "application/json",
			referer: "https://www.areamarker.com/daily-yamazaki/top",
			"x-amss-shopsite-corp-id": "daily-yamazaki",
		});
	});
});

describe("polite fetch", () => {
	it("同じ shard 内のリクエストは1秒以上あける", async () => {
		vi.useFakeTimers();
		const times: number[] = [];
		vi.stubGlobal("fetch", vi.fn(async () => (times.push(Date.now()), new Response("{}"))));
		const f = createPoliteFetch();
		const run = (async () => {
			await f("https://x/1");
			await f("https://x/2");
			await f("https://x/3");
		})();
		await vi.runAllTimersAsync();
		await run;
		expect(times[1]! - times[0]!).toBeGreaterThanOrEqual(1000);
		expect(times[2]! - times[1]!).toBeGreaterThanOrEqual(1000);
	});

	it.each([429, 403])("HTTP %i は HaltError", async (status) => {
		vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status })));
		const err = await createPoliteFetch()("https://x/").catch((e) => e);
		expect(err).toBeInstanceOf(HaltError);
		expect(err.status).toBe(status);
	});

	it("500 は HaltError ではない通常のエラー", async () => {
		vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 500 })));
		const err = await createPoliteFetch()("https://x/").catch((e) => e);
		expect(err).not.toBeInstanceOf(HaltError);
		expect(err.status).toBe(500);
	});
});

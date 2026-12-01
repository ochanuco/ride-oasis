import { afterEach, describe, expect, it, vi } from "vitest";
import { ministop } from "../src/chains/ministop.ts";
import { createPoliteFetch, HaltError } from "../src/polite.ts";
import { fixture, fixtureJson, scriptedFetch } from "./fixtures.ts";

afterEach(() => vi.unstubAllGlobals());

type Shop = { storeCode: string };
const pages = fixtureJson<{ page1: Shop[]; page2: Shop[] }>("ministop-pages.json");
const top = () => new Response(fixture("ministop-top.html"));
const page = (shops: Shop[], maxPage: number, totalCount: number) => () => Response.json({ pageProps: { shops, maxPage, totalCount } });

describe("ミニストップ", () => {
	it("shard は全国をまとめた 1 つ", () => {
		expect(ministop.planShards()).toEqual(["all"]);
	});

	it("トップの buildId で一覧 JSON を maxPage まで取り、storeCode を store_id にする", async () => {
		const f = scriptedFetch([top, page(pages.page1, 2, 3), page(pages.page2, 2, 3)]);
		const out = await ministop.fetchShard("all", { fetch: f.fetch });
		expect(f.calls.map((c) => c.url)).toEqual([
			"https://map.ministop.co.jp/",
			"https://map.ministop.co.jp/_next/data/pMJVvMzI6R68axKvG5D_7/all.json?page=1",
			"https://map.ministop.co.jp/_next/data/pMJVvMzI6R68axKvG5D_7/all.json?page=2",
		]);
		expect(out.stores.map((s) => s.store_id)).toEqual([...pages.page1, ...pages.page2].map((s) => s.storeCode));
		expect(out.stores[0]?.source_url).toBe("https://map.ministop.co.jp/all/");
	});

	it("空のページが来たら maxPage の前でも止まる", async () => {
		const f = scriptedFetch([top, page(pages.page1, 5, 2), page([], 5, 2)]);
		const out = await ministop.fetchShard("all", { fetch: f.fetch });
		expect(out.stores).toHaveLength(2);
		expect(f.calls).toHaveLength(3);
	});

	it("maxPage がなければ空のページまで取る", async () => {
		const noMax = (shops: Shop[]) => () => Response.json({ pageProps: { shops } });
		const f = scriptedFetch([top, noMax(pages.page1), noMax(pages.page2), noMax([])]);
		const out = await ministop.fetchShard("all", { fetch: f.fetch });
		expect(out.stores).toHaveLength(3);
		expect(f.calls).toHaveLength(4);
	});

	it("終わりが来ないまま上限のページ数に達したら失敗にする", async () => {
		const f = scriptedFetch([top, ...Array.from({ length: 200 }, (_, i) => () => Response.json({ pageProps: { shops: [{ storeCode: String(i) }] } }))]);
		await expect(ministop.fetchShard("all", { fetch: f.fetch })).rejects.toThrow(/no end of list/);
	});

	it("集めた件数が totalCount と合わなければ失敗にする", async () => {
		const f = scriptedFetch([top, page(pages.page1, 1, 5)]);
		await expect(ministop.fetchShard("all", { fetch: f.fetch })).rejects.toThrow(/totalCount is 5/);
	});

	it("buildId が見つからなければ失敗にする", async () => {
		const f = scriptedFetch([() => new Response("<html></html>")]);
		await expect(ministop.fetchShard("all", { fetch: f.fetch })).rejects.toThrow(/buildId/);
	});

	it.each([429, 403])("HTTP %i は HaltError で止まる", async (status) => {
		vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status })));
		await expect(ministop.fetchShard("all", { fetch: createPoliteFetch() })).rejects.toBeInstanceOf(HaltError);
	});
});

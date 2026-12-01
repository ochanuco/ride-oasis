import { afterEach, describe, expect, it, vi } from "vitest";
import { MICHI_PREF_CODES, michiNoEki, parseStationsPage } from "../src/chains/michinoeki.ts";
import { createPoliteFetch, HaltError } from "../src/polite.ts";
import { fixture, scriptedFetch } from "./fixtures.ts";

afterEach(() => vi.unstubAllGlobals());

const search = fixture("michi-no-eki-search.html");
const pagination = fixture("michi-no-eki-pagination.html");

describe("道の駅", () => {
	it("shard はサイト独自の都道府県コード 10 から 56", () => {
		expect(michiNoEki.planShards()).toEqual(MICHI_PREF_CODES);
		expect(MICHI_PREF_CODES).toHaveLength(47);
		expect(MICHI_PREF_CODES[0]).toBe("10");
		expect(MICHI_PREF_CODES[46]).toBe("56");
	});

	it("一覧の 1 ページ目に埋め込まれた全駅を 1 回で取り、駅の番号を store_id にする", async () => {
		const f = scriptedFetch([() => new Response(search)]);
		const out = await michiNoEki.fetchShard("10", { fetch: f.fetch });
		expect(f.calls.map((c) => c.url)).toEqual(["https://www.michi-no-eki.jp/stations/search/10/all/all"]);
		expect(out.stores.map((s) => s.store_id)).toEqual(["18786", "18787", "18788"]);
		expect(out.stores[1]?.payload).toEqual({
			id: "18787",
			name: "スタープラザ　芦別",
			lat: "43.5255178",
			lng: "142.1888941",
			link: "/stations/views/18787",
		});
	});

	it("駅数がページ送りの数に収まれば受け付ける", () => {
		const boxes = Array.from({ length: 128 }, (_, i) => `<div class="js-data-box" data-name="n${i}" data-link="/stations/views/${i}" data-lat="43" data-lng="141"></div>`);
		expect(parseStationsPage("10", boxes.join("\n") + pagination)).toHaveLength(128);
	});

	it("ページ送りが 4 ページあるのに駅が 1 ページ分しかなければ失敗にする", () => {
		expect(() => parseStationsPage("10", search.replace("<!--PAGINATION-->", pagination))).toThrow(/do not fit 4 list pages/);
	});

	it("駅が 1 つもなければ失敗にする", () => {
		expect(() => parseStationsPage("22", "<html></html>")).toThrow(/0 stations/);
	});

	it("名前の文字参照を戻す", () => {
		const html = `<div class="js-data-box" data-name="A&amp;B" data-link="/stations/views/1" data-lat="1" data-lng="2"></div>`;
		expect(parseStationsPage("22", html)[0]?.payload).toMatchObject({ name: "A&B" });
	});

	it.each([429, 403])("HTTP %i は HaltError で止まる", async (status) => {
		vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status })));
		await expect(michiNoEki.fetchShard("10", { fetch: createPoliteFetch() })).rejects.toBeInstanceOf(HaltError);
	});
});

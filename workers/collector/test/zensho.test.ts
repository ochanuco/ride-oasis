import { afterEach, describe, expect, it, vi } from "vitest";
import { NAKAU_CONFIG, SUKIYA_CONFIG } from "../src/chains/index.ts";
import { createZenshoChain, parseSearch, PREF_NAMES } from "../src/chains/zensho.ts";
import type { SearchResponse } from "../src/chains/zensho.ts";
import { createPoliteFetch, HaltError } from "../src/polite.ts";
import { fixtureJson, scriptedFetch } from "./fixtures.ts";

afterEach(() => vi.unstubAllGlobals());

const found = () => fixtureJson<{ list: string; mapdata: { name: string; link: string }[] }>("sukiya-search.json");
const empty = () => fixtureJson<SearchResponse>("nakau-search-empty.json");
const top = () => new Response("<html></html>", { headers: { "set-cookie": "zensho-maps-cid=abc123; path=/; HttpOnly" } });

describe("すき家となか卯の検索応答", () => {
	it("一覧 HTML の住所を shopclick の番号で mapdata に付け、詳細リンクの番号を store_id にする", () => {
		const out = parseSearch("sukiya", "東京都", found());
		expect(out.map((s) => s.store_id)).toEqual(["1610", "1353"]);
		expect(out[0]?.payload).toMatchObject({ name: "東京駅京橋店", link: "/jp/detail/1610.html", address: "東京都中央区京橋1-1-9 レオ八重洲ビル1F" });
	});

	it("住所の欄がない店は address を null にし、ほかの店はそのまま取る", () => {
		const data = found();
		data.list = data.list.replace(/<dl class="address">[\s\S]*?<\/dl>/, "");
		const out = parseSearch("sukiya", "東京都", data);
		expect(out[0]?.payload).toMatchObject({ address: null });
		expect(out[1]?.payload).toMatchObject({ address: "東京都中央区八丁堀4-8-2" });
	});

	it("該当なしの応答は 0 件として扱う", () => {
		expect(parseSearch("nakau", "沖縄県", empty())).toEqual([]);
	});

	it("一部だけを返す応答（morelist で続きを足す形）は失敗にする", () => {
		const data = found();
		data.list = data.list.replace("（1〜2件）", "（1〜1件）").replace("<strong>2</strong>", "<strong>60</strong>");
		expect(() => parseSearch("sukiya", "東京都", data)).toThrow(/partial/);
	});

	it("件数の見出しと mapdata の数が違えば失敗にする", () => {
		const data = found();
		data.mapdata = data.mapdata.slice(0, 1);
		expect(() => parseSearch("sukiya", "東京都", data)).toThrow(/partial or inconsistent/);
	});

	it("一覧の店名が mapdata と食い違えば失敗にする", () => {
		const data = found();
		data.mapdata = [data.mapdata[1]!, data.mapdata[0]!];
		expect(() => parseSearch("sukiya", "東京都", data)).toThrow(/does not match/);
	});

	it("該当なしの文言がない空の mapdata は失敗にする", () => {
		expect(() => parseSearch("nakau", "沖縄県", { list: "", mapdata: [] })).toThrow(/not-found/);
	});
});

describe.each([
	[SUKIYA_CONFIG, "https://maps.sukiya.jp"],
	[NAKAU_CONFIG, "https://maps.nakau.co.jp"],
])("$chain の shard", (config, origin) => {
	const chain = createZenshoChain(config);

	it("shard は全国をまとめた 1 つ", () => {
		expect(chain.planShards()).toEqual(["all"]);
	});

	it("トップで得た cookie を付けて 47 都道府県を住所検索し、重複を除いて返す", async () => {
		const f = scriptedFetch([top, ...PREF_NAMES.map((p) => () => Response.json(p === "東京都" || p === "神奈川県" ? found() : empty()))]);
		const out = await chain.fetchShard("all", { fetch: f.fetch });
		expect(f.calls).toHaveLength(48);
		expect(f.calls[0]?.url).toBe(`${origin}/jp/index.html`);
		const search = f.calls[1]!;
		expect(search.url).toBe(`${origin}/api/search`);
		expect(search.init?.method).toBe("POST");
		expect(search.init?.headers).toMatchObject({ cookie: "zensho-maps-cid=abc123", referer: `${origin}/jp/address.html` });
		expect(Object.fromEntries(new URLSearchParams(String(search.init?.body)))).toEqual({ address: "北海道", map: "1" });
		expect(new URLSearchParams(String(f.calls[47]?.init?.body)).get("address")).toBe("沖縄県");
		expect(out.stores.map((s) => s.store_id)).toEqual(["1610", "1353"]);
		expect(out.stores[0]?.source_url).toBe(`${origin}/jp/address.html`);
	});

	it("途中の都道府県で一部だけの応答が来たら、残りを取らずに失敗にする", async () => {
		const partial = found();
		partial.list = partial.list.replace("（1〜2件）", "（1〜1件）");
		const f = scriptedFetch([top, () => Response.json(empty()), () => Response.json(partial), () => Response.json(empty())]);
		await expect(chain.fetchShard("all", { fetch: f.fetch })).rejects.toThrow(/partial/);
		expect(f.calls).toHaveLength(3);
	});

	it.each([429, 403])("HTTP %i は HaltError で止まる", async (status) => {
		vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status })));
		await expect(chain.fetchShard("all", { fetch: createPoliteFetch() })).rejects.toBeInstanceOf(HaltError);
	});

	it("検索が 500 を返したら終わりとみなさず失敗にする", async () => {
		const responses = [top(), new Response("", { status: 500 })];
		vi.stubGlobal("fetch", vi.fn(async () => responses.shift()!));
		await expect(chain.fetchShard("all", { fetch: createPoliteFetch(0) })).rejects.toMatchObject({ status: 500 });
	});
});

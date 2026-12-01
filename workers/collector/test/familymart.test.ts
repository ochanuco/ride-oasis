import { afterEach, describe, expect, it, vi } from "vitest";
import { familymart, FAMILYMART_POINTS_URL } from "../src/chains/familymart.ts";
import { createPoliteFetch, HaltError } from "../src/polite.ts";
import { fixtureJson, scriptedFetch } from "./fixtures.ts";

afterEach(() => vi.unstubAllGlobals());

type Points = { total: number; items: { key: string; latitude: number }[] };

describe("ファミリーマート", () => {
	it("shard は全国をまとめた 1 つ", () => {
		expect(familymart.planShards()).toEqual(["all"]);
	});

	it("1 回の取得で全店を返し、key を store_id にする", async () => {
		const body = fixtureJson<Points>("familymart-points.json");
		const f = scriptedFetch([() => Response.json(body)]);
		const out = await familymart.fetchShard("all", { fetch: f.fetch });
		expect(f.calls.map((c) => c.url)).toEqual([FAMILYMART_POINTS_URL]);
		expect(out.stores.map((s) => s.store_id)).toEqual(body.items.map((i) => i.key));
		expect(out.stores[0]).toMatchObject({ source_url: FAMILYMART_POINTS_URL, payload: { latitude: body.items[0]!.latitude } });
	});

	it("items が空なら失敗にする", async () => {
		const f = scriptedFetch([() => Response.json({ total: 0, items: [] })]);
		await expect(familymart.fetchShard("all", { fetch: f.fetch })).rejects.toThrow(/empty/);
	});

	it("key のない店があれば失敗にする", async () => {
		const f = scriptedFetch([() => Response.json({ items: [{ name: "x" }] })]);
		await expect(familymart.fetchShard("all", { fetch: f.fetch })).rejects.toThrow(/key missing/);
	});

	it.each([429, 403])("HTTP %i は HaltError で止まる", async (status) => {
		vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status })));
		await expect(familymart.fetchShard("all", { fetch: createPoliteFetch() })).rejects.toBeInstanceOf(HaltError);
	});
});

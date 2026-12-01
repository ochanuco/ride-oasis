import type { ChainModule } from "./types.ts";

export const FAMILYMART_POINTS_URL = "https://store.family.co.jp/api/points";

type PointsResponse = { items?: { key?: unknown }[] };

// 全国の約 1.6 万店が 1 回の応答（約 16MB）で返るので、shard は 1 つにする
export const familymart: ChainModule = {
	chain: "familymart",
	queueBinding: "QUEUE_FAMILYMART",
	planShards: () => ["all"],
	async fetchShard(_shardKey, ctx) {
		const res = await ctx.fetch(FAMILYMART_POINTS_URL);
		const items = ((await res.json()) as PointsResponse).items;
		if (!Array.isArray(items) || items.length === 0) throw new Error("familymart: items missing or empty");
		const stores = items.map((item) => {
			if (typeof item.key !== "string" || item.key === "") throw new Error("familymart: key missing");
			return { store_id: item.key, source_url: FAMILYMART_POINTS_URL, payload: item };
		});
		return { stores };
	},
};

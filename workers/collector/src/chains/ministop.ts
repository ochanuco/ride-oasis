import type { ChainModule, StoreRecord } from "./types.ts";

export const MINISTOP_ORIGIN = "https://map.ministop.co.jp";
const SOURCE_URL = `${MINISTOP_ORIGIN}/all/`;
const MAX_PAGES = 200;

type AllPage = { pageProps?: { shops?: { storeCode?: unknown }[]; maxPage?: unknown; totalCount?: unknown } };

// 一覧の JSON は Next.js の buildId を含む URL にしかないので、毎回トップから buildId を読む
export function extractBuildId(html: string): string {
	const id = html.match(/"buildId":"([^"]+)"/)?.[1];
	if (!id) throw new Error("ministop: buildId not found");
	return id;
}

export const ministop: ChainModule = {
	chain: "ministop",
	queueBinding: "QUEUE_MINISTOP",
	planShards: () => ["all"],
	async fetchShard(_shardKey, ctx) {
		const buildId = extractBuildId(await (await ctx.fetch(`${MINISTOP_ORIGIN}/`)).text());
		const byCode = new Map<string, StoreRecord>();
		let totalCount: number | undefined;
		for (let page = 1; page <= MAX_PAGES; page++) {
			const res = await ctx.fetch(`${MINISTOP_ORIGIN}/_next/data/${encodeURIComponent(buildId)}/all.json?page=${page}`);
			const props = ((await res.json()) as AllPage).pageProps;
			const shops = props?.shops;
			if (!Array.isArray(shops)) throw new Error(`ministop: shops missing on page ${page}`);
			if (shops.length === 0) break;
			for (const shop of shops) {
				if (typeof shop.storeCode !== "string" || shop.storeCode === "") throw new Error(`ministop: storeCode missing on page ${page}`);
				byCode.set(shop.storeCode, { store_id: shop.storeCode, source_url: SOURCE_URL, payload: shop });
			}
			if (typeof props?.totalCount === "number") totalCount = props.totalCount;
			if (typeof props?.maxPage === "number" && page >= props.maxPage) break;
			if (page === MAX_PAGES) throw new Error(`ministop: no end of list within ${MAX_PAGES} pages`);
		}
		// ページの途中で並びが変わると取りこぼすので、件数が合わない回は失敗にして閉店の誤検知を防ぐ
		if (totalCount !== undefined && byCode.size !== totalCount) {
			throw new Error(`ministop: collected ${byCode.size} stores but totalCount is ${totalCount}`);
		}
		return { stores: [...byCode.values()] };
	},
};

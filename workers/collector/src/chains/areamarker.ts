import type { ChainModule, QueueBinding } from "./types.ts";

export type AreamarkerConfig = { chain: string; queueBinding: QueueBinding; host: string; corpId: string; referer: string };

export const PREF_CODES = Array.from({ length: 47 }, (_, i) => String(i + 1).padStart(2, "0"));

const PAGE_SIZE = 200;
const MAX_PAGES = 200;

type SearchResponse = {
	result?: { hits?: { hit?: { fields?: Record<string, unknown> }[]; search_after?: unknown[] } };
};

export function createAreamarkerChain(config: AreamarkerConfig): ChainModule {
	const url = `https://${config.host}/v1/search-by-condition`;
	return {
		chain: config.chain,
		queueBinding: config.queueBinding,
		planShards: () => [...PREF_CODES],
		async fetchShard(prefCode, ctx) {
			const stores = [];
			let searchAfter: unknown[] | undefined;
			for (let page = 0; page < MAX_PAGES; page++) {
				// fields を省くと lat_en / lon_en を含む全項目が返る
				const body: Record<string, unknown> = {
					paging_mode: "search_after",
					sort: "+kyo_id",
					size: PAGE_SIZE,
					corp_id: config.corpId,
					search_conditions: [{ field: "pre_code", value: prefCode, comparison_operator: "=" }],
				};
				if (searchAfter) body.search_after = searchAfter;
				const res = await ctx.fetch(url, {
					method: "POST",
					headers: {
						"content-type": "application/json",
						referer: config.referer,
						"x-amss-shopsite-corp-id": config.corpId,
					},
					body: JSON.stringify(body),
				});
				const hits = ((await res.json()) as SearchResponse).result?.hits;
				const pageHits = hits?.hit ?? [];
				for (const h of pageHits) {
					const fields = h.fields ?? {};
					const id = fields.kyo_id;
					if (typeof id !== "string" || id === "") throw new Error(`${config.chain}: kyo_id missing in shard ${prefCode}`);
					stores.push({ store_id: id, source_url: config.referer, payload: fields });
				}
				const next = hits?.search_after;
				if (pageHits.length === 0 || !next || next.length === 0 || (searchAfter && next[0] === searchAfter[0])) break;
				searchAfter = next;
			}
			return { stores };
		},
	};
}

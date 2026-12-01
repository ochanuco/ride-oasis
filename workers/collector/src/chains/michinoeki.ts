import { decodeHtml } from "./html.ts";
import type { ChainModule, StoreRecord } from "./types.ts";

// 都道府県の JIS コードに 9 を足した、サイト独自の番号を使う。北海道が 10 で、沖縄県が 56 になる
export const MICHI_PREF_CODES = Array.from({ length: 47 }, (_, i) => String(i + 10));

const ORIGIN = "https://www.michi-no-eki.jp";
const PAGE_SIZE = 36;

function attrs(tag: string): Record<string, string> {
	const out: Record<string, string> = {};
	for (const m of tag.matchAll(/data-([a-z-]+)="([^"]*)"/g)) out[m[1]!] = decodeHtml(m[2]!);
	return out;
}

function lastPageIndex(html: string): number {
	const block = html.match(/<div class="pagination">[\s\S]*?<\/div>\s*<\/div>/)?.[0];
	if (!block) return 0;
	return Math.max(0, ...[...block.matchAll(/[?&]page=(\d+)/g)].map((m) => Number(m[1])));
}

// 一覧の 1 ページ目に、地図用として都道府県内の全駅の名前と座標が埋め込まれている。2 ページ目以降も同じ全駅分なので取りに行かない。
// 住所は詳細ページにしかないので、ここでは取らない
export function parseStationsPage(prefCode: string, html: string): Omit<StoreRecord, "source_url">[] {
	const byId = new Map<string, Omit<StoreRecord, "source_url">>();
	for (const m of html.matchAll(/<div class="js-data-box"([^>]*)>/g)) {
		const a = attrs(m[1]!);
		const id = a.link?.match(/^\/stations\/views\/(\d+)$/)?.[1];
		if (!id) throw new Error(`michi-no-eki: station link missing in ${prefCode}`);
		byId.set(id, { store_id: id, payload: { id, name: a.name, lat: a.lat, lng: a.lng, link: a.link } });
	}
	// 埋め込みが表示中のページ分だけに変わったら取りこぼすので、ページ送りの数と駅数が食い違えば失敗にする
	const pages = lastPageIndex(html) + 1;
	if (byId.size <= (pages - 1) * PAGE_SIZE || byId.size > pages * PAGE_SIZE) {
		throw new Error(`michi-no-eki: ${byId.size} stations do not fit ${pages} list pages in ${prefCode}`);
	}
	return [...byId.values()];
}

export const michiNoEki: ChainModule = {
	chain: "michi-no-eki",
	queueBinding: "QUEUE_MICHI_NO_EKI",
	planShards: () => [...MICHI_PREF_CODES],
	async fetchShard(prefCode, ctx) {
		const url = `${ORIGIN}/stations/search/${prefCode}/all/all`;
		const html = await (await ctx.fetch(url)).text();
		return { stores: parseStationsPage(prefCode, html).map((s) => ({ ...s, source_url: url })) };
	},
};

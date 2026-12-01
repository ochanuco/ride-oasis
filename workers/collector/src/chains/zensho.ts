import { stripTags } from "./html.ts";
import type { ChainModule, QueueBinding, StoreRecord } from "./types.ts";

export type ZenshoConfig = { chain: string; queueBinding: QueueBinding; origin: string };

export const PREF_NAMES = [
	"北海道", "青森県", "岩手県", "宮城県", "秋田県", "山形県", "福島県", "茨城県", "栃木県", "群馬県",
	"埼玉県", "千葉県", "東京都", "神奈川県", "新潟県", "富山県", "石川県", "福井県", "山梨県", "長野県",
	"岐阜県", "静岡県", "愛知県", "三重県", "滋賀県", "京都府", "大阪府", "兵庫県", "奈良県", "和歌山県",
	"鳥取県", "島根県", "岡山県", "広島県", "山口県", "徳島県", "香川県", "愛媛県", "高知県", "福岡県",
	"佐賀県", "長崎県", "熊本県", "大分県", "宮崎県", "鹿児島県", "沖縄県",
];

const SESSION_COOKIE = "zensho-maps-cid";

type MapItem = { name?: unknown; link?: unknown; [k: string]: unknown };
export type SearchResponse = { list?: unknown; mapdata?: unknown };

function sessionCookie(headers: Headers): string | undefined {
	const values = typeof headers.getSetCookie === "function" ? headers.getSetCookie() : [headers.get("set-cookie") ?? ""];
	for (const v of values) {
		const m = v.match(new RegExp(`(?:^|[;,]\\s*)${SESSION_COOKIE}=([^;,]+)`));
		if (m) return m[1];
	}
	return undefined;
}

// 住所は mapdata になく、一覧 HTML にだけある。各 <li> の shopclick(i) が mapdata[i] を指すので、番号と店名の両方で突き合わせる
export function parseSearch(chain: string, query: string, data: SearchResponse): Omit<StoreRecord, "source_url">[] {
	const list = typeof data.list === "string" ? data.list : "";
	const mapdata = Array.isArray(data.mapdata) ? (data.mapdata as MapItem[]) : null;
	if (!mapdata) throw new Error(`${chain}: mapdata missing for ${query}`);
	if (mapdata.length === 0) {
		if (list.includes("みつかりませんでした")) return [];
		throw new Error(`${chain}: empty mapdata without a not-found message for ${query}`);
	}
	// サイトには先頭だけを返して morelist で続きを足す作りがあるので、全件が 1 回で返っていない応答は受け付けない
	const count = list.match(/検索結果：<strong>(\d+)<\/strong>件\s*（1〜(\d+)件）/);
	const total = Number(count?.[1]);
	if (!count || total !== Number(count[2]) || total !== mapdata.length) {
		throw new Error(`${chain}: partial or inconsistent result for ${query} (header ${count?.[0] ?? "missing"}, mapdata ${mapdata.length})`);
	}
	const addresses = new Map<number, string | null>();
	for (const chunk of list.split("<li>").slice(1)) {
		const m = chunk.match(/shopclick\((\d+)\)[\s\S]*?<h2>([\s\S]*?)<\/h2>/);
		if (!m) continue;
		const i = Number(m[1]);
		const name = mapdata[i]?.name;
		if (typeof name !== "string" || !stripTags(m[2]!).endsWith(stripTags(name)) || addresses.has(i)) {
			throw new Error(`${chain}: list item ${i} does not match mapdata for ${query}`);
		}
		const address = chunk.match(/<dl class="address"><dt>住所：<\/dt><dd>([\s\S]*?)<\/dd>/)?.[1];
		addresses.set(i, address === undefined ? null : stripTags(address) || null);
	}
	if (addresses.size !== mapdata.length) throw new Error(`${chain}: ${addresses.size} list items for ${mapdata.length} stores in ${query}`);
	return mapdata.map((item, i) => {
		const id = typeof item.link === "string" ? item.link.match(/^\/jp\/detail\/(\d+)\.html$/)?.[1] : undefined;
		if (!id) throw new Error(`${chain}: detail link missing for ${query}`);
		return { store_id: id, payload: { ...item, address: addresses.get(i) } };
	});
}

// 全国をまとめて返す検索はすき家で 500 になるので、住所の文字列一致で都道府県ごとに取る。都道府県ごとなら、確かめた範囲では 1 回の応答に全件が入る
export function createZenshoChain(config: ZenshoConfig): ChainModule {
	const sourceUrl = `${config.origin}/jp/address.html`;
	return {
		chain: config.chain,
		queueBinding: config.queueBinding,
		planShards: () => ["all"],
		async fetchShard(_shardKey, ctx) {
			const top = await ctx.fetch(`${config.origin}/jp/index.html`);
			const cid = sessionCookie(top.headers);
			await top.body?.cancel();
			const byId = new Map<string, StoreRecord>();
			for (const pref of PREF_NAMES) {
				const headers: Record<string, string> = {
					"content-type": "application/x-www-form-urlencoded; charset=UTF-8",
					"x-requested-with": "XMLHttpRequest",
					referer: sourceUrl,
				};
				if (cid) headers.cookie = `${SESSION_COOKIE}=${cid}`;
				const res = await ctx.fetch(`${config.origin}/api/search`, {
					method: "POST",
					headers,
					body: new URLSearchParams({ address: pref, map: "1" }).toString(),
				});
				for (const s of parseSearch(config.chain, pref, (await res.json()) as SearchResponse)) {
					byId.set(s.store_id, { ...s, source_url: sourceUrl });
				}
			}
			return { stores: [...byId.values()] };
		},
	};
}

// 取得元への歯止め: shard 内のリクエスト間隔を最低1秒あけ、429 / 403 を受けたら止める。
export class HaltError extends Error {
	constructor(
		public readonly status: number,
		public readonly url: string,
	) {
		super(`halted by HTTP ${status}: ${url}`);
		this.name = "HaltError";
	}
}

export class HttpError extends Error {
	constructor(
		public readonly status: number,
		public readonly url: string,
	) {
		super(`HTTP ${status}: ${url}`);
		this.name = "HttpError";
	}
}

export const MIN_INTERVAL_MS = 1000;

// 取得元の調査をこのブラウザの User-Agent で行い、その応答を前提にモジュールを書いたので、同じ値を送る
export const USER_AGENT =
	"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export type PoliteFetch = (url: string, init?: RequestInit) => Promise<Response>;

// 返す関数は shard ごとに作る。前回のリクエストからの経過で待つので、最初の1回は待たない
export function createPoliteFetch(minIntervalMs: number = MIN_INTERVAL_MS): PoliteFetch {
	let last: number | null = null;
	return async (url, init) => {
		if (last !== null) {
			const wait = last + minIntervalMs - Date.now();
			if (wait > 0) await new Promise((r) => setTimeout(r, wait));
		}
		last = Date.now();
		const headers = new Headers(init?.headers);
		if (!headers.has("user-agent")) headers.set("user-agent", USER_AGENT);
		const res = await fetch(url, { ...init, headers });
		if (res.status === 429 || res.status === 403) throw new HaltError(res.status, url);
		if (!res.ok) throw new HttpError(res.status, url);
		return res;
	};
}

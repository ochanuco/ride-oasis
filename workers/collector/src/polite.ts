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
		const res = await fetch(url, init);
		if (res.status === 429 || res.status === 403) throw new HaltError(res.status, url);
		if (!res.ok) throw new HttpError(res.status, url);
		return res;
	};
}

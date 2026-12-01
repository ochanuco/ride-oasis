export type QueryParam = { name: string; type: "STRING" | "INT64"; value: string };

type QueryResponse = {
	jobComplete?: boolean;
	jobReference?: { jobId: string; location?: string };
	pageToken?: string;
	rows?: { f: { v: string | null }[] }[];
};

const POLL_INTERVAL_MS = 1000;
const MAX_POLLS = 60;

async function bqFetch(accessToken: string, url: string, init?: RequestInit): Promise<QueryResponse> {
	const res = await fetch(url, {
		...init,
		headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
	});
	if (!res.ok) throw new Error(`BigQuery query failed: ${res.status} ${(await res.text()).slice(0, 1000)}`);
	return (await res.json()) as QueryResponse;
}

// 標準 SQL を流し、最初の列を文字列で返す。行を読むときは SELECT TO_JSON_STRING(t) の 1 列にして、f/v の形と数値の型の読み直しを避ける
export async function runQuery(
	accessToken: string,
	projectId: string,
	location: string,
	query: string,
	params: QueryParam[] = [],
): Promise<string[]> {
	const base = `https://bigquery.googleapis.com/bigquery/v2/projects/${projectId}/queries`;
	let body = await bqFetch(accessToken, base, {
		method: "POST",
		body: JSON.stringify({
			query,
			useLegacySql: false,
			location,
			timeoutMs: 20_000,
			...(params.length > 0 && {
				parameterMode: "NAMED",
				queryParameters: params.map((p) => ({
					name: p.name,
					parameterType: { type: p.type },
					parameterValue: { value: p.value },
				})),
			}),
		}),
	});
	const jobId = body.jobReference?.jobId;
	const results = (pageToken?: string) => {
		const url = new URL(`${base}/${jobId}`);
		url.searchParams.set("location", location);
		url.searchParams.set("timeoutMs", "10000");
		if (pageToken) url.searchParams.set("pageToken", pageToken);
		return bqFetch(accessToken, url.toString());
	};

	for (let i = 0; body.jobComplete === false; i++) {
		if (!jobId || i >= MAX_POLLS) throw new Error("BigQuery query did not complete in time");
		await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
		body = await results();
	}

	const values: string[] = [];
	for (;;) {
		for (const row of body.rows ?? []) {
			const v = row.f[0]?.v;
			if (typeof v === "string") values.push(v);
		}
		if (!body.pageToken) return values;
		body = await results(body.pageToken);
	}
}
